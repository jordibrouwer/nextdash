<p align="center">
  <img src="logo-ascii-on-black-large.png" alt="nextDash" width="640">
</p>

# nextDash — User Manual

**A complete guide to the keyboard-first bookmark dashboard.**

**🧩 New: official browser extensions.** Save the page you are on and search your bookmarks from any tab. How it works is in [§22.1 The extension](#221-the-extension).

<table>
  <tr>
    <td align="center"><a href="https://chromewebstore.google.com/detail/nextdash-bookmark-saver/jpgmhccpiikhmbfljlflbnpjmdjcimip"><img src="static/img/extension/chrome.png" alt="Chrome" width="40" height="40" /><br /><b>Chrome Web Store</b></a><br /><sub>Chrome, Edge, Brave, Vivaldi and other Chromium browsers</sub></td>
    <td align="center"><a href="https://addons.mozilla.org/firefox/addon/nextdash-bookmark-saver/"><img src="static/img/extension/firefox.png" alt="Firefox" width="40" height="40" /><br /><b>Firefox Add-ons</b></a><br /><sub>Firefox 140 or later, on a computer</sub></td>
  </tr>
</table>

| | Resource | Where to look |
|---|----------|---------------|
| 🚀 | **Install & security** | [README.md](README.md): Docker, environment variables, production setup |
| 📋 | **Release history** | [CHANGELOG.md](CHANGELOG.md): every version, new and fix |
| 🗂️ | **Shortcut cheat sheet** | Press **?** or **F1** on the dashboard (live, searchable). Printable: [PDF](nextDash-cheatsheet.pdf?raw=true) / [HTML](nextDash-cheatsheet.html?raw=true). Regenerate with `npm run generate:cheatsheet`. |
| 💬 | **In-app help** | **Config → Help**, in English, Dutch, German, French, Spanish and Chinese |
| 🎨 | **A new look, and more than 400 themes** | Every material draws a surface of its own and a fresh install starts on **Tarnished Brass**; 223 theme families in light and dark, twelve characters, more than 280 backdrops and twelve ready-made looks, tried live on your own page with **`Shift + A`** and saved only on Apply. See [§17A The new look](#17a-the-new-look), [§17 Appearance](#17-appearance) and [the theme studio](#the-theme-studio) |
| 🏠 | **Self-hosting?** | The [Self-hosted guide](#self-hosted-guide) right below the contents: containers, bookmarks, health and push notifications working as one |
| 🔤 | **Glossary** | [100 key terms](#glossary), each linked to where it is explained |

This manual describes nextDash as it is now. It follows the same topics as Config → Help and goes into more detail. What changed in which release is in the [changelog](CHANGELOG.md).

---

<a id="table-of-contents"></a>

## 📚 Table of contents

**Start here**

| If you… | Read | Then |
|---|---|---|
| 🆕 just installed nextDash | [2 · First launch](#first-launch) → [3 · Core concepts](#3-core-concepts) | [5 · Adding bookmarks](#5-adding-bookmarks) |
| ⌨️ want to stop using the mouse | [7 · Keyboard](#7-keyboard) | [8 · Search, commands and finders](#8-search-commands-and-finders) |
| 🏠 run it next to your own services | [Self-hosted guide](#self-hosted-guide) | [15 · Containers](#15-containers), [12 · Checks & health](#12-checks-health) |
| 🎨 want it to look like yours | [17 · Appearance](#17-appearance), [17A · The new look](#17a-the-new-look) | [16 · Widgets](#16-widgets) |
| 🔤 met a word you don't know | [Glossary](#glossary) | |

**All chapters**

<details>
<summary><a href="#self-hosted-guide">Self-hosted guide: containers, bookmarks and health</a></summary>

- [What it gives you](#sh-what-it-gives-you)
- [Set it up in four steps](#sh-set-it-up)
- [Link each web UI to a bookmark](#sh-link-bookmarks)
- [Monitor it](#sh-monitor)
- [Get told: alerts, push and notices](#sh-get-told)
- [Keep it current](#sh-keep-current)
- [Keep it tidy](#sh-keep-tidy)
- [Unraid](#sh-unraid)
- [A homelab page](#sh-homelab-page)
- [A morning routine](#sh-morning-routine)
- [Keys and commands for daily use](#sh-keys)

</details>

<details>
<summary><b>1.</b> <a href="#1-what-is-nextdash">What is nextDash?</a></summary>

- [What you can do](#what-you-can-do)
- [What nextDash is not](#what-nextdash-is-not)

</details>

<details>
<summary><b>2.</b> <a href="#2-installation-and-first-launch">Installation and first launch</a></summary>

- [Docker Compose (recommended)](#docker-compose-recommended)
- [Unraid (Community Applications)](#unraid-community-applications)
- [Build from source](#build-from-source)
- [Which branch to clone](#which-branch-to-clone)
- [First launch](#first-launch)

</details>

<details>
<summary><b>3.</b> <a href="#3-core-concepts">Core concepts</a></summary>

- [Pages](#31-pages)
- [Categories](#32-categories)
- [Bookmarks](#33-bookmarks)
- [The inbox](#34-the-inbox)
- [Views](#35-views)

</details>

<details>
<summary><b>4.</b> <a href="#4-the-dashboard">The dashboard</a></summary>

- [The header](#the-header)
- [The page switcher](#the-page-switcher)
- [The action buttons](#the-action-buttons)
- [The grid](#the-grid)
- [The link preview card](#the-link-preview-card)

</details>

<details>
<summary><b>5.</b> <a href="#5-adding-bookmarks">Adding bookmarks</a></summary>

- [Quick add (`&`)](#51-quick-add)
- [The full form (`+`, `Ctrl + Shift + A`)](#52-the-full-form-ctrl-shift-a)
- [Paste a URL (`Ctrl + V`)](#53-paste-a-url-ctrl-v)
- [Other routes](#54-other-routes)
- [A link you already have](#a-link-you-already-have)

</details>

<details>
<summary><b>6.</b> <a href="#6-opening-and-editing-bookmarks">Opening and editing bookmarks</a></summary>

- [With the mouse](#with-the-mouse)
- [The right-click menu](#the-right-click-menu)
- [Reminders](#bookmark-reminders)
- [Related links](#related-links)
- [Editing in place](#editing-in-place)
- [Pin for a while](#pin-for-a-while)
- [A featured bookmark](#featured-bookmark)
- [Usage](#usage)
- [Usage heat (`Shift + D`)](#usage-heat)
- [Recent bookmarks (`*`)](#recent-bookmarks)
- [Quick launch (`Shift + Q`)](#quick-launch)
- [Hypr mode](#hypr-mode)

</details>

<details>
<summary><b>7.</b> <a href="#7-keyboard">Keyboard</a></summary>

- [Views and panels](#71-views-and-panels)
- [Moving on the grid](#72-moving-on-the-grid)
- [Acting on a bookmark](#73-acting-on-a-bookmark)
- [Acting on a category or widget](#74-acting-on-a-category-or-widget)
- [Selecting several](#75-selecting-several)
- [The cheat sheet](#76-the-cheat-sheet)

</details>

<details>
<summary><b>8.</b> <a href="#8-search-commands-and-finders">Search, commands and finders</a></summary>

- [Just type](#81-just-type)
- [Filters](#82-filters)
- [Beyond the current page](#83-beyond-the-current-page)
  - [Searching the web](#searching-the-web)
- [From the browser's address bar](#84-from-the-browsers-address-bar)
- [Commands (`:`)](#85-commands)
- [Finders (`!`)](#86-finders)

</details>

<details>
<summary><b>9.</b> <a href="#9-pages-categories-and-collections">Pages, categories and collections</a></summary>

- [Pages](#91-pages)
- [Categories](#92-categories)
- [Sorting and folding](#93-sorting-and-folding)
- [Moving and reordering bookmarks](#94-moving-and-reordering-bookmarks)
- [Spreading a category across columns](#95-spreading-a-category-across-columns)
- [Smart collections](#96-smart-collections)
- [Custom and tag collections](#97-custom-and-tag-collections)
- [Page templates](#98-page-templates)
- [Sharing a page as an image](#99-sharing-a-page-as-an-image)

</details>

<details>
<summary><b>10.</b> <a href="#10-tags">Tags</a></summary>

- [Tags on a bookmark](#101-tags-on-a-bookmark)
- [Filtering by tag](#102-filtering-by-tag)
- [Managing tags](#103-managing-tags)
- [Tag suggestions](#104-tag-suggestions)
- [Notes](#105-notes)

</details>

<details>
<summary><b>11.</b> <a href="#11-the-bookmarks-view">The Bookmarks view</a></summary>

- [The rail](#111-the-rail)
- [The toolbar and the list](#112-the-toolbar-and-the-list)
- [The side panel](#113-the-side-panel)
- [Selecting several](#114-selecting-several)
- [The row menu](#115-the-row-menu)
- [Keys](#116-keys)
- [Work through and the header band](#117-work-through-and-the-header-band)
- [Collection health](#118-collection-health)
- [A bookmark's health in large](#119-a-bookmarks-health-in-large)
- [Rot report](#1110-rot-report)
- [Unsorted and Promote](#1111-unsorted-and-promote)
- [Pages & categories modal](#1112-pages-categories-modal)
- [Addresses](#1113-addresses)
- [The Tests tab: network checks](#1114-the-tests-tab-network-checks)

</details>

<details>
<summary><b>12.</b> <a href="#12-checks-health">Checks & health</a></summary>

- [Availability modes](#121-availability-modes)
- [Expected response](#122-expected-response)
- [Drift](#123-drift)
- [Alerts](#124-alerts)
- [Maintenance windows](#125-maintenance-windows)
- [Keeping a copy of a page](#126-keeping-a-copy-of-a-page)
- [The status page](#127-the-status-page)
- [The timeline](#128-the-timeline)

</details>

<details>
<summary><b>13.</b> <a href="#13-inbox">Inbox</a></summary>

- [Getting links in](#131-getting-links-in)
- [The view](#132-the-view)
- [Acting on links](#133-acting-on-links)
- [Triage](#134-triage)
- [Keeping a link: Unsorted and Promote](#135-keeping-a-link-unsorted-and-promote)
- [Settings](#136-settings)

</details>

<details>
<summary><b>14.</b> <a href="#14-watch-feeds">Watch feeds</a></summary>

- [Following a site](#141-following-a-site)
- [What you see](#142-what-you-see)
- [The news window](#143-the-news-window)
- [Managing it](#144-managing-it)

</details>

<details>
<summary><b>15.</b> <a href="#15-containers">Containers</a></summary>

- [Opening it](#151-opening-it)
- [The list](#152-the-list)
- [The side panel](#153-the-side-panel)
- [Keys](#154-keys)
- [Actions and updates](#155-actions-and-updates)
- [What it needs](#156-what-it-needs)
- [Disk](#157-disk)
- [The logs window](#158-the-logs-window)
- [Notices](#159-notices)
- [Apps it finds on its own](#1510-apps-it-finds-on-its-own)
- [Other Docker hosts](#1511-other-docker-hosts)
- [Compose stacks](#1512-compose-stacks)
- [The Service overview](#1513-the-service-overview)

</details>

<details>
<summary><b>16.</b> <a href="#16-widgets">Widgets</a></summary>

- [The kinds](#161-the-kinds)
- [Adding and arranging](#162-adding-and-arranging)
  - [When a widget shows](#widget-when-it-shows)
- [On the dashboard](#163-on-the-dashboard)
- [System widgets and what they need](#164-system-widgets-and-what-they-need)
- [The Custom widget](#165-the-custom-widget)
  - [Step by step](#custom-widget-step-by-step)
  - [Sign-in](#custom-widget-sign-in)
  - [Paths and shapes](#custom-widget-paths)
  - [Presets](#custom-widget-presets)
  - [When it shows nothing](#custom-widget-troubleshooting)
- [Unraid widgets](#166-unraid-widgets)
- [The Garden](#167-the-garden)

</details>

<details>
<summary><b>16A.</b> <a href="#16a-glances">Glances</a></summary>

- [Opening it](#16a1-opening-it)
- [What it needs](#16a2-what-it-needs)
- [The sections](#16a3-the-sections)
- [The record, History and incidents](#16a4-the-record)
- [Several hosts](#16a5-several-hosts)
- [The Docker host](#16a6-the-docker-host)
- [The widget](#16a7-the-widget)
- [Notices](#16a8-notices)
- [The tour](#16a9-the-tour)
- [Config → Glances](#16a10-config-glances)
- [Keys](#16a11-keys)
- [When something is wrong](#16a12-troubleshooting)

</details>

<details>
<summary><b>17.</b> <a href="#17-appearance">Appearance</a></summary>

- [Themes](#171-themes)
  - [The theme studio](#the-theme-studio)
  - [Themes that catch the light](#themes-that-catch-the-light)
- [Character](#172-character)
- [Surfaces](#173-surfaces)
- [Type and background](#174-type-and-background)
- [Custom themes](#175-custom-themes)
- [Layout and rows](#176-grid-and-rows)
- [Header and action buttons](#177-header-and-action-buttons)
- [Date and weather](#178-date-and-weather)
- [Finding and resetting](#179-finding-and-resetting)

</details>

<details>
<summary><b>17A.</b> <a href="#17a-the-new-look">The new look</a></summary>

- [What changed](#17a1-what-changed)
- [Why](#17a2-why)
- [Everyone gets Aurora Glass, and the way back](#17a3-everyone-gets-aurora-glass-and-the-way-back)
- [New and changed backdrops](#17a4-backdrops)
- [The neutral themes](#17a5-neutrals)

</details>

<details>
<summary><b>18.</b> <a href="#18-config">Config</a></summary>

- [The sections](#181-the-sections)
- [Tabs and saving](#182-tabs-and-saving)
- [Finding a setting](#183-finding-a-setting)
- [Config → Bookmarks](#184-config-bookmarks)
- [Behavior and Monitoring](#185-behavior)
- [Config → Inbox](#186-config-inbox)
- [Config → Containers](#187-config-containers)
- [Overview, Help and About](#188-overview-help-and-about)
- [Config keys](#189-config-keys)

</details>

<details>
<summary><b>19.</b> <a href="#19-statistics">Statistics</a></summary>

- [The tabs: Overview, Usage, Collection, Inbox and Health](#19-statistics)

</details>

<details>
<summary><b>20.</b> <a href="#20-data-backups-and-import">Data, backups and import</a></summary>

- [Backups & data](#201-backups-data)
- [Sources](#202-sources)
- [Webhooks](#203-webhooks)
- [Icons & previews](#204-icons-previews)
- [Trash](#205-trash)
- [Reset](#206-reset)

</details>

<details>
<summary><b>21.</b> <a href="#21-logs">Logs</a></summary>

- [Server logs](#211-server-logs)
- [Activity trail](#212-activity-trail)

</details>

<details>
<summary><b>22.</b> <a href="#22-browser-extension-and-capture">Browser extension and capture</a></summary>

- [The extension](#221-the-extension)
- [Capture without the extension](#222-capture-without-the-extension)

</details>

<details>
<summary><b>23.</b> <a href="#23-phones-tablets-and-the-installed-app">Phones, tablets and the installed app</a></summary>

- [What changes on a phone or tablet](#23-phones-tablets-and-the-installed-app)
- [The tab bar](#the-tab-bar)
- [The start screen](#the-start-screen)
- [Search on a phone](#search-on-a-phone)
- [Status and pausing notifications](#status-and-pause)
- [Show a block on desktop or phone only](#show-on)
- [Touch gestures](#touch-gestures)
- [Install as an app](#install-as-an-app)

</details>

<details>
<summary><b>24.</b> <a href="#24-security-and-self-hosting">Security and self-hosting</a></summary>

- [Production Docker](#241-production-docker)
- [The write token](#242-the-write-token)
- [Local addresses and outgoing requests](#243-local-addresses-and-outgoing-requests)
- [CORS](#244-cors)
- [Content-Security-Policy](#245-content-security-policy)
- [The MCP endpoint](#246-the-mcp-endpoint)
- [What nextDash contacts](#247-what-nextdash-contacts)
- [Analytics](#248-analytics)
- [Operations](#249-operations)
- [Sharing the status page over the internet](#2410-sharing-the-status-page-over-the-internet)
- [The assistant](#2411-the-assistant)

</details>

<details>
<summary><b>25.</b> <a href="#25-troubleshooting">Troubleshooting</a></summary>

- [The dashboard is empty after install](#the-dashboard-is-empty-after-install)
- [The dashboard says "Host not allowed"](#host-not-allowed)
- [The dashboard does not load](#the-dashboard-does-not-load)
- [A change in another tab does not show](#a-change-in-another-tab-does-not-show)
- [A shortcut does not open its bookmark](#a-shortcut-does-not-open-its-bookmark)
- [Bookmarks seem to be missing](#bookmarks-seem-to-be-missing)
- [A data file is damaged](#a-data-file-is-damaged)
- [An import says "0 new"](#an-import-says-0-new)
- [A bookmark with a private address is refused](#a-bookmark-with-a-private-address-is-refused)
- [A self-hosted service shows as broken](#a-self-hosted-service-shows-as-broken)
- [The colours look wrong after the system switched to dark](#the-colours-look-wrong-after-the-system-switched-to-dark)
- [A new release does not seem to have arrived](#a-new-release-does-not-seem-to-have-arrived)
- [The update check fails](#the-update-check-fails)
- [The Quick start bar does not appear](#the-quick-start-bar-does-not-appear)
- [The weather does not show](#the-weather-does-not-show)
- [The Calendar widget shows nothing](#the-calendar-widget-shows-nothing)
- [The RSS widget shows nothing](#the-rss-widget-shows-nothing)
- [A system widget shows no figures](#a-system-widget-shows-no-figures)
- [Browser notifications do not arrive](#browser-notifications-do-not-arrive)
- [The extension cannot save](#the-extension-cannot-save)
- [The Containers view is missing or read-only](#the-containers-view-is-missing-or-read-only)

</details>

<details>
<summary><b>26.</b> <a href="#26-quick-reference">Quick reference</a></summary>

- [Most-used keys](#most-used-keys)
- [Config](#config)
- [Addresses](#addresses)
- [Data location](#data-location)

</details>

<details>
<summary><b>27.</b> <a href="#glossary">Glossary</a></summary>

- [A](#glossary-a) · [B](#glossary-b) · [C](#glossary-c) · [D](#glossary-d) · [E](#glossary-e) · [F](#glossary-f) · [H](#glossary-h) · [I](#glossary-i) · [L](#glossary-l) · [M](#glossary-m) · [N](#glossary-n) · [P](#glossary-p) · [Q](#glossary-q) · [R](#glossary-r) · [S](#glossary-s) · [T](#glossary-t) · [U](#glossary-u) · [V](#glossary-v) · [W](#glossary-w)

</details>

🔤 **[Glossary](#glossary)**: 100 key terms, one line each, linked to where it is explained.
📌 **[Quick reference](#26-quick-reference)**: the keys, config sections and addresses on one screen.

---

<a id="self-hosted-guide"></a>

## 🏠 Self-hosted guide: containers, bookmarks and health

Most people who self-host keep three things apart: a dashboard with links to their services, something that tells them when a service is down, and something to look at their Docker containers. nextDash does all three on one screen, and it knows they are about the same services. The bookmark for Sonarr, the Sonarr container and the check that watches it are linked, so a problem shows up wherever you happen to look, and the fix is one key away.

This guide shows how the pieces fit together. Each part links to the chapter with every detail.

<a id="sh-what-it-gives-you"></a>

### What it gives you

| Question | Where you see the answer |
|---|---|
| *Is everything running?* | The **Containers view** (`Shift + C`): every container with a status glow, CPU, RAM, healthcheck, restarts and an orange **↑** for an update waiting ([§15](#15-containers)) |
| *How is a machine doing over time?* | The **Glances page** (`Shift + G`): processor, memory, disks, processes and containers of a Glances 4 host, with a record of thirty days, graphs, incidents and a forecast for filling disks ([§16A](#16a-glances)) |
| *Can I actually reach it?* | The bookmark of its web UI, set to **Monitor**: checked by the server, with uptime, response time and certificate ([§12](#12-checks-health)) |
| *Which link belongs to which container?* | The bookmark mark on a container's row, in the colour of that bookmark's checks. The Bookmarks view also has a cube after the bookmark's name, in the container's state, with **Runs in** on its side panel ([§15.2](#152-the-list)) |
| *What went wrong, and when?* | The container's **Timeline** (crashes with exit code, out-of-memory kills, health changes, updates, rollbacks) and the bookmark's **Health in large** (every check, every outage) |
| *Will I hear about it?* | One set of alert channels and push notifications for sites going down, certificates running out and containers stopping, restarting, turning unhealthy or running hot ([§12.4](#124-alerts), [§15.9](#159-notices)) |
| *Is it up to date?* | Image update checks with release notes, skip and hold, a history, a rollback, and optional nightly updates that roll themselves back on failure ([§15.5](#155-actions-and-updates)) |
| *Where did my disk go?* | The **Disk** tab: images, volumes, build cache and bind mounts, biggest first, with clean-ups that say what they free ([§15.7](#157-disk)) |
| *How is the machine?* | The **Processor**, **Memory**, **Disks**, **Containers** and **Container list** widgets on the dashboard ([§16.4](#164-system-widgets-and-what-they-need)). For your other machines there are also the four **Beszel** widgets ([§16.1](#161-the-kinds)) and the **Glances** widget |

The difference with separate tools is in the links between those rows. A container that keeps restarting is a red glow in the Containers view, a problem on its Container list row, a notice on your phone and, because its web UI stops answering, a red mark on its bookmark, an outage in that bookmark's history and a downtime alert. Each place leads to the others with a click.

<a id="sh-set-it-up"></a>

### Set it up in four steps

nextDash runs fine without any of this; the steps below add the self-hosting half. [§15.6](#156-what-it-needs) has every detail, including Unraid, Synology and QNAP.

1. **Give it the Docker socket.** Mount `/var/run/docker.sock` and set `NEXTDASH_DOCKER_SOCKET=/var/run/docker.sock`. The Containers view, the Containers widgets and the header icon appear. Read-only (`:ro`) is enough to look.
2. **Decide whether it may act.** `NEXTDASH_DOCKER_CONTROL=1` allows start, stop, pause, restart, update, remove, rollback, automatic updates and Disk clean-ups. Without it the view only reads, which is sensible for a first week.
3. **Set a write token.** `NEXTDASH_WRITE_TOKEN` with a long random string (`openssl rand -hex 32`). Access to the Docker socket is root on the host, so other websites and scripts must not be able to send requests in your name.
4. **Put a gate in front.** The token is not a login: the dashboard hands it to every browser that opens the page. Keep nextDash behind Tailscale or a reverse proxy with authentication ([§24](#24-security-and-self-hosting)). With actions on, anyone who can open the dashboard can stop your containers.

```yaml
services:
  nextdash:
    image: ghcr.io/jordibrouwer/nextdash:latest
    ports:
      - "8080:8080"
    volumes:
      - ./data:/app/data
      - /var/run/docker.sock:/var/run/docker.sock:ro
      - /mnt:/host/root/mnt:ro,rslave              # for the Disks widget
    environment:
      - NEXTDASH_DOCKER_SOCKET=/var/run/docker.sock
      - NEXTDASH_DOCKER_CONTROL=1
      - NEXTDASH_WRITE_TOKEN=change-me-to-a-long-random-string
      - NEXTDASH_HOST_ROOT=/host/root
      # - NEXTDASH_RUN_AS_ROOT=1                   # only if the log says "owned by gid 0"
    restart: unless-stopped
```

Then open **Config → Containers**. **Connection** shows what the server sees: socket, actions, write token, its own container. Fill in **Docker host address** (the server's LAN address or name, such as `192.168.1.10` or `tower.local`) so port links open on the server rather than on the machine you are browsing from, and switch **Check for image updates** to every 6, 12 or 24 hours.

<a id="sh-link-bookmarks"></a>

### Link each web UI to a bookmark

No bookmarks for your services yet? With the socket mounted, nextDash offers them itself: a card lists the containers that answer with a web page, and **Add** puts them on the page, each with an icon, a status check and the link to its container already made ([§15.10](#1510-apps-it-finds-on-its-own)).

You probably have bookmarks for your services already. nextDash finds the one that belongs to each container on its own, in this order, and stops at the first step that finds exactly one:

1. the bookmark you chose in the container's side panel, under **Bookmark**;
2. a bookmark on the same port of this server: `http://192.168.1.10:8989` for a container publishing 8989;
3. a bookmark whose subdomain is the container's name (`sonarr.example.com`), as a reverse proxy gives it;
4. a bookmark titled after the container.

Once linked, the container's row shows a small bookmark mark: green when its checks pass, red when it is broken or down, an outline when nothing checks it. A click opens the bookmark in the Bookmarks view. The other way round, the bookmark's row in the Bookmarks view carries a cube in the container's state ([§11.2](#112-the-toolbar-and-the-list)), and its side panel shows **Details → Address → Runs in**, a link to the container.

The links, and what comes out of them:

```mermaid
flowchart LR
    B[Bookmark<br>sonarr.lan] --- C[Container<br>sonarr]
    B --- H[Check<br>up / down / drift]
    C -->|update waiting| U[Orange ↑<br>badge and count]
    C -->|stops · restarts · unhealthy| A[Alert or notice<br>push · webhook]
    H -->|down · up · certificate| A
```

**When the guess is wrong** (two bookmarks on one port, a service behind a path rather than a subdomain), choose the bookmark by hand under the container's **Bookmark → Linked bookmark**, or *No bookmark*. A container without a bookmark at all is a hint: add one, so it shows on your dashboard and can be monitored.

**When the web UI is somewhere else** (behind your reverse proxy, on another port), set it in the side panel's **Custom → Web UI address**. `[IP]` stands for this server. The list, the Container list widget, search and `:docker <name> open` all use it.

<a id="sh-monitor"></a>

### Monitor it

A running container may not be a working service: it can be *up* while its web UI shows an error page, its database is gone or its certificate has expired. The bookmark checks the service the way you use it, from the outside.

1. Open the bookmark (from the container's row, or the Bookmarks view) and set its availability to **Monitor**: `c` on the dashboard, `c` in the Bookmarks view.
2. Choose how often: 5 minutes to 24 hours, 15 minutes by default.
3. For a service that answers *200* while it is broken, open **Expected response** and give it a phrase that only shows when it works, or the status codes that count as healthy.
4. For a service behind a sign-in, give it an **Address to check instead** (a `/health` or `/api/status` endpoint) and, if needed, a stored sign-in from a Custom widget.
5. A self-signed certificate on your LAN? Tick **Accept a certificate this machine does not trust**.

Local addresses are checked once **Allow local bookmarks** is on ([§24.3](#243-local-addresses-and-outgoing-requests)). Planned downtime (the nightly backup that stops a database) goes in a **maintenance window** ([§12.5](#125-maintenance-windows)), so it opens no incident and sends no alert.

**Collection health** shows uptime and certificates for every monitor at once; the **Uptime**, **Certificates** and **Domains** widgets put the same on a dashboard page.

<a id="sh-get-told"></a>

### Get told: alerts, push and notices

Containers and bookmark checks send bad news to the same place.

**Where it goes.** Set it up once under **Monitoring → Notifications**:

- **Downtime alerts**: Slack, Discord, Telegram, Gotify, **ntfy**, **Pushover**, **Apprise** (which passes an alert on to mail, Matrix, Signal and more; [§12.4](#124-alerts)) or your own JSON receiver. **Send test alert** proves the route. ntfy alerts carry **Open link** and **Health** buttons, and failures go out at a higher priority than recoveries.
- **Browser notifications**: push to your phone, tablet or desktop, even with nextDash closed. Press **Enable on this device** on each device. On iPhone and iPad, add nextDash to the home screen first, and serve it over HTTPS ([§23](#23-phones-tablets-and-the-installed-app)).

**What arrives there:**

| From | Message |
|---|---|
| A monitored bookmark | Down, after the failures in a row you chose (3 by default), and up again with how long it was down |
| A certificate | 30, 7 and 3 days before it expires |
| A container | Stopped unexpectedly, keeps restarting (three crashes in ten minutes), turned unhealthy, and recovered |
| A container running hot | Above the CPU or memory line for longer than you allow (90 % for 10 minutes until you change it), and back under it |
| An automatic update | Done, rolled back and why, or not possible |

For containers on your phone, also switch on **Notify when a container stops, keeps restarting or turns unhealthy** under the browser notifications.

**Keeping it quiet.** nextDash leaves out what you did yourself: a stop you asked for is not a notice, nor is a crash the restart policy fixes within 30 seconds. One incident is one notice; four or more at once become one message, and a host that takes many bookmarks down together sends one downtime alert. Mute what you do not care about (a container with `m` or its row menu, a bookmark with **Do not alert me about this bookmark**) and it still shows its state on screen. **Config → Containers → Muted containers** says where container notices go, and **Hidden containers** keeps test containers out of the view and the widget count altogether. To hold notices overnight, or to be reminded of an outage that goes on, use **Quiet hours** and **Reminders** ([§12.5](#125-maintenance-windows)). Once a week the **Weekly digest** sums it all up: what broke, what can be updated, what nobody opens ([§12.4](#weekly-digest)).

**For other programs.** Outgoing webhooks send `health.down`, `health.up`, `health.cert-expiring` and `health.domain-expiring`, signed, to anything that listens, such as Home Assistant, n8n or a script ([§20.3](#203-webhooks)).

<a id="sh-keep-current"></a>

### Keep it current

With **Check for image updates** on, nextDash asks each image's registry for a newer version on the interval you chose. A container with one waiting gets an orange **↑**, the header icon a count, and the **Updates** filter lists them all. The side panel's **What's new** tab shows the release notes behind the update before you take it.

- **Update one**: `u` on the row, or `:docker sonarr update`. Update and remove always ask first.
- **Update a stack**: **Group by project**, then **Update (n)** on the compose project's row.
- **Update a selection**: tick rows with `x`, then **Update** in the bar.
- **Skip this version**: when a release is known to be bad. A newer one counts again.
- **Hold updates**: for a container you pin on purpose, such as a database.
- **Roll back**: while the old image is still on the host, **Roll back to …** puts the container back on it, without a download, and skips the version it leaves.

**Update automatically** lets nextDash do it for you, in a nightly window (03:00 to 05:00 until you change it). Each container is updated one at a time and then watched for five minutes. If it stops, starts again on its own or turns unhealthy, it is rolled back to the image it had and that version is skipped. You get a notice either way. Good candidates are stateless apps with a healthcheck; keep databases and anything with a migration on **Hold** and update those by hand.

Because the bookmark is monitored too, an update that leaves the container running but breaks the web UI still raises a downtime alert in the morning.

<a id="sh-keep-tidy"></a>

### Keep it tidy

- **Disk** (`]` in the Containers view) shows what images, volumes and the build cache take up, and what can be reclaimed. Clear unused or dangling images, the build cache and stopped containers in bulk; volumes go one at a time, after typing **delete**. A dangling image that is still a container's way back says *rollback for …* before you remove it. On Unraid, **Bind mounts** lists the appdata folders each container uses, with **Measure** to size one.
- **The logs window** (`l`, or `:docker <name> logs` from anywhere) follows a container's log live, with search, a filter, stdout and stderr apart, and download.
- **The timeline** keeps thirty days of what happened to each container, which is useful after a night of automatic updates, or when a container *seemed* fine.
- The **Containers** widget can show **reclaimable** space, so a filling disk shows up on the dashboard before it becomes a problem.

<a id="sh-unraid"></a>

### Unraid

nextDash reads an Unraid server through its own API. It needs Unraid 7.2, or an older Unraid with the Unraid Connect plugin. Set it up once under **Config → Unraid**: the address, an API key with the role **Viewer** (Settings → Management Access → API Keys in Unraid), and a test. From then on:

- **Seven widgets** show the server on a page: an overview, the array with every disk, parity, shares by where they live, VMs, the UPS and Unraid's notifications ([§16.6](#166-unraid-widgets)).
- **Alerts** reach you through the channels downtime and container alerts use: Unraid's own ALERT notifications, the array stopping, a parity check that finished with errors, a disk whose error count went up.
- **Read only.** nextDash never starts, stops or changes anything on the server.

More is on the way: further Unraid integration is being worked on for future versions of nextDash.

<a id="sh-homelab-page"></a>

### A homelab page

Give your services their own page (*Homelab*, *Server*) and put the bookmarks for every web UI on it, grouped the way you think of them: *Media*, *Network*, *Home*, *Tools*. Then add widgets beside them ([§16](#16-widgets)):

| Widget | Why on this page |
|---|---|
| **Containers** | Running and total, failing healthchecks, restarts, updates waiting, reclaimable space, incidents in 24 hours, the three busiest |
| **Container list** | Every container on its own row, problems first; a click opens it in the Containers view or goes straight to its web UI |
| **Uptime** | The monitored bookmarks on this page, worst first, with a heartbeat |
| **Certificates** | The ones that run out soon |
| **Network tests** | The TCP, Ping, DNS, TLS and JSON checks you put on your services, with their state and a heartbeat |
| **Domains** | The domain names that run out soon, by registered domain |
| **Health** | Broken, down and changed bookmarks on this page; each figure opens its filter |
| **Processor**, **Memory**, **Disks** | The machine itself; name `/mnt/user` and `/mnt/cache` on Unraid |
| **Beszel systems**, **Beszel attention** | Your other machines, through a Beszel hub: whether each is up and how busy and full it is, or only the ones that need a look |
| **Custom** | Figures from the services themselves: the queue in Sonarr, blocked queries in Pi-hole, a sensor in Home Assistant, CPU and memory in Proxmox, with 41 services filled in ([§16.5](#165-the-custom-widget)) |

<p align="center">
  <img src="screenshots/manual.md/sh-homelab.jpg" alt="A Homelab page: bookmarks for each web UI with their response times, beside the Containers, Container list, Uptime, Memory and Certificates widgets" width="860">
</p>
<p align="center"><sub>A homelab page: web UI bookmarks with response times, beside the Containers, Container list, Uptime, Memory and Certificates widgets.</sub></p>

Set a widget to two columns and it shows more detail: the container failing by name, the expiry date of a certificate, the load behind the processor's percentage.

<a id="sh-morning-routine"></a>

### A morning routine

What a check of your setup can look like, all from the keyboard:

1. Open the homelab page. The Containers widget says *0 incidents*, Uptime is green, nothing waits in Certificates.
2. Or not: a notice on your phone said the automatic update of Paperless was rolled back at 04:09, and its bookmark sent a downtime alert and a recovery around the same time. `Shift + C` opens the Containers view; Paperless runs again, on its old image.
3. `Enter` opens its side panel. The **Timeline** shows the update at 04:05, the crashes after it and the rollback. **Updates → History** names both versions.
4. `l` opens the logs window; search for `error` to see why the new version failed.
5. The version stays skipped until a newer one arrives. **Hold updates** if you would rather wait for a fix before nextDash tries again.
6. Click its bookmark mark: the bookmark's **Health** tab shows the minutes of downtime that matched the crashes.
7. `]` for Disk: the new image that failed is still on the host, used by nothing. Clear **Unused images** once you are sure; a later update downloads what it needs.
8. Elsewhere, an orange **↑**: `#docker?filter=updates`, read **What's new** for each, and update what you trust.

<a id="sh-keys"></a>

### Keys and commands for daily use

| Key or command | Does |
|---|---|
| <kbd>Shift</kbd> + <kbd>C</kbd> | Open the Containers view |
| <kbd>Shift</kbd> + <kbd>G</kbd> | Open the Glances page |
| `:docker <name>` | Find a container from anywhere; add `open`, `logs`, `start`, `stop`, `restart`, `pause`, `update` or `remove` |
| <kbd>s</kbd> · <kbd>r</kbd> · <kbd>p</kbd> · <kbd>u</kbd> | Start or stop, restart, pause, update the selected container |
| <kbd>l</kbd> · <kbd>m</kbd> · <kbd>d</kbd> | Logs window, mute notices, Disk |
| <kbd>x</kbd> · <kbd>Shift</kbd> + <kbd>X</kbd> · <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>A</kbd> | Tick one, a run, everything the filter shows |
| <kbd>/</kbd> | Search the containers |
| <kbd>Shift</kbd> + <kbd>C</kbd> | Change a bookmark's availability (Off, Periodic, Monitor) on the dashboard |
| `#docker?filter=updates` | The containers with an update waiting |
| `#bookmarks?health=monitored` | Every monitored bookmark, with its uptime |

The full list is in [§15.4](#154-keys) and on `?`.

---

<a id="1-what-is-nextdash"></a>

## 1. ✨ What is nextDash?

nextDash is a self-hosted dashboard you open in your browser. It keeps your links, shows how your services and machines are doing, and puts both on one screen.

- There are no accounts: one installation, one set of data on disk.
- There is no cloud: your data lives as plain JSON files in a directory you control.
- It is keyboard first: you can search, switch pages, add, edit and run commands without the mouse.

It began as a place for bookmarks, and bookmarks are still the core: grouped by **page** (Work, Home) and **category** (Dev, News), with search, a command palette, an inbox for links you have not filed yet and a Bookmarks view. Around them sit more tools:

- **Monitoring.** Link health checks, uptime, certificate and domain expiry, page drift, a status page and alerts.
- **Containers.** A Containers view for the machine's own Docker containers, linked to the bookmarks of their web UIs.
- **Widgets.** Weather, calendar, feeds, your machine, media and home services, and any service that answers with JSON.
- **A look of your own.** Themes, backdrops and a theme studio.

<a id="what-you-can-do"></a>

### ✅ What you can do

| Area | Examples |
|------|----------|
| **Organise** | Pages, categories, drag and drop, pins, tags, notes, smart collections |
| **Find** | Type to search, filters, a command palette, finders for other sites |
| **Add** | One-line quick add, the full form, paste a URL, browser extension, share sheet, bookmarklet, imports |
| **Watch** | Broken links, uptime monitoring, certificate expiry, page drift, alerts |
| **Show** | Widgets for health, inbox, feeds, weather, calendar, your machine, your containers and your own services |
| **Customise** | 223 theme families, 280+ backdrops, materials and surfaces, layout, header and action buttons, six languages |
| **Keep** | Automatic backups, a 30-day trash, local copies of pages, HTML and CSV export |

<a id="what-nextdash-is-not"></a>

### 🚫 What nextDash is not

- Not a multi-user service. Anyone who can reach the address can read and change the data. See [Security and self-hosting](#24-security-and-self-hosting).
- Not a feed reader. Watch feeds and the RSS widget tell you what is new; they keep only the newest entries of the feeds you follow.

<sub>[↑ Contents](#table-of-contents)</sub>

---

<a id="2-installation-and-first-launch"></a>

## 2. ⚙️ Installation and first launch

<a id="docker-compose-recommended"></a>

### 🐳 Docker Compose (recommended)

```yaml
services:
  nextDash:
    image: ghcr.io/jordibrouwer/nextdash:latest
    container_name: nextDash
    ports:
      - "8080:8080"
    volumes:
      - ./data:/app/data
    environment:
      - PORT=8080
    restart: unless-stopped
```

```sh
docker compose up -d
```

Open `http://localhost:8080`.

From a git checkout, `docker-compose.prod.yml` is the production file (only `./data` is mounted; the assets are built into the binary) and `docker-compose.yml` is for development (it mounts `./static`, `./locales` and `./templates`). The development file ships with `NEXTDASH_DOCKER_CONTROL=0` and `NEXTDASH_RUN_AS_ROOT=0` and the Docker socket commented out. Put your own mounts and variables in a `docker-compose.override.yml` beside it: Compose reads that file on its own, and your changes stay out of the checkout.

**Never delete `./data` while the container runs.** `./data` is a bind mount: the folder disappears from your disk, but the container keeps writing into a directory that no longer exists, and the data is gone at the next restart. Nothing in the app shows it.

- **Check.** If `docker ps` shows the container running while `./data` is gone on the host, copy the data back out first: `docker exec nextDash tar cf - -C /app data | tar xf - -C .`, then `docker compose up -d --force-recreate` so the mount points at the new folder. (`nextDash` is the `container_name` in the snippet above; use the name in your own compose file.)
- **Clean reset.** `docker compose down`, delete `./data`, then `docker compose up -d`. nextDash makes the folder and its default files again.

<a id="unraid-community-applications"></a>

### 🗄️ Unraid (Community Applications)

nextDash is in Unraid's Community Applications, so on Unraid there is no compose file to write.

1. Open the **Apps** tab and search for **nextDash**.
2. Click **Install**. The template opens with every row filled in.
3. Check the rows below, then click **Apply**. Unraid pulls the image and starts the container.
4. Open it from the **Docker** tab: click the icon and choose **WebUI**, or go to `http://<server>:8103`.

| Row | Default | What it is |
|-----|---------|------------|
| **WebUI Port** | `8103` | The port on the server. Change it if something else uses `8103`; inside the container it stays `8080` |
| **AppData** | `/mnt/user/appdata/nextdash/` | All your data: bookmarks, settings, icons, backups. Back this folder up with the rest of appdata |
| **Write token** | empty | A long random string. Needed before the Containers view may start or stop anything, and for scripts that change data ([§24.2](#242-the-write-token)) |
| **Trusted proxies** | empty | The address of your reverse proxy, when nextDash sits behind one |
| **Host proc**, **Host disks** | `/proc`, `/mnt`, read only | Let the Processor, Memory and Disks widgets read the server rather than the container |
| **Docker socket** | `/var/run/docker.sock`, read only | Lets the Containers widget and view see the server's containers |
| **Docker actions** | `0` | Set to `1` to start, stop, restart and update containers from nextDash. Needs the write token |
| **Run as root** | `0` | Leave at `0`. Unraid's socket belongs to the `docker` group, which nextDash joins on its own |

Every row except the port and AppData is optional: nextDash runs as a plain bookmark dashboard without them, and you can add them later under Docker → nextDash → **Edit**.

**After the first launch.**

- **Disks.** In the Disks widget, name `/mnt/user` for the whole array and `/mnt/cache` for the cache pool; `/mnt/diskN` shows one disk ([§15.6](#156-what-it-needs)).
- **The Unraid widgets.** Seven widgets read the server through Unraid's own API: overview, array, parity, shares, VMs, UPS and notifications. They need an API key with the role **Viewer**, set once under **Config → Unraid** ([§16.6](#166-unraid-widgets)).
- **A look that fits.** **Unraid Black**, **Unraid Azure**, **Unraid Ember** and **Unraid Blaze** follow Unraid's own colours, each in dark and light ([§17](#17-appearance)).
- **Updates.** Unraid shows when a new image is out: **update ready** on the Docker tab. Click it, or let the Auto Update Applications plugin do it.

<a id="build-from-source"></a>

### 🧱 Build from source

```sh
go build -o nextDash && ./nextDash
```

Data is stored in `./data` next to the binary. `NEXTDASH_DATA_DIR` points it elsewhere.

**Without building.** Each release carries a binary for Linux (amd64, arm64, 32-bit ARM v7), macOS and Windows ([README](README.md#without-docker-release-binaries)). The Docker images cover the same Linux processors.

<p align="center"><img src="screenshots/manual.md/02-install-routes.svg" alt="Three ways to install end at the same place. Docker Compose, the recommended route, pulls the ghcr.io image and mounts the data folder; Unraid, through Community Applications, uses an AppData folder; building from source runs the binary with a data folder beside it. All three keep your bookmarks, inbox, settings, icons and backups in that one data folder. Small dots travel from each route to the folder" width="720"></p>
<p align="center"><sub>Three routes in, one place for your data.</sub></p>

<a id="which-branch-to-clone"></a>

### 🌿 Which branch to clone

| Branch | Use it for |
|--------|------------|
| **`main`** (default) | Self-hosting and Docker builds: the released code |
| **`dev`** | Contributing: tests, scripts and work in progress |

<a id="first-launch"></a>

### 🚦 First launch

1. **One question first** (**v1.35.0**). A new install opens on a single window: *Welcome*, the language (taken from your browser when it is one of the six), and *How do you want to start?* **Keep these example links**, **Start with an empty page**, a ready-made page (Homelab, Media server, Developer; [§9.8](#98-page-templates)) or **Import my bookmarks**. Closing the window keeps the example links. A ready-made page takes the place of the examples, the inbox's included. On a phone it is three short steps instead: keep the example links or start empty (with the language beside it), one first link (you can skip it), then **Go to the dashboard**.
2. **The Quick start bar.** It sits at the bottom of the screen and opens when you click it; it no longer opens by itself. It holds the language, *About you* (weather and your name), *Your bookmarks* (**Import a CSV file** needs a `url` column; name, category, tags and notes are optional, and a link points to the other ways in under [§20](#20-data-backups-and-import)), *Look & learn* and the **Next steps**: ten, in the order a reader would take them: take the 1-minute tour, open the Bookmarks view, browse by tag, open the Inbox view, add a widget, turn on status checks, set up notifications, open the Config settings, learn the shortcuts and add a second page. On an Unraid server an eleventh, *Connect your Unraid server*, opens Config → Unraid. Three show at a time; **Show … more** lists the rest, and each step ticks itself off when you do it.
3. **Quiet first days.** Until you add a link of your own (the form, a paste, the extension, an import, the inbox, any way), or for three days, a new install offers nothing by itself: no tips or suggestions in the bell, no coach notes, no corner cards, no *new* labels, no What's new, no apps card, no Quick launch corner button and no intros. A link that is down, an update and a reminder you set still come. **Show quick start again** (Behavior → Privacy & sync → Onboarding) brings the bar back after **Close for good**.
4. **Example bookmarks.** Kept the example links? A new install starts with twelve links on one page, enough to try search, tags and the keys on without a pile to clear away. **main** has Development, Homelab and Daily, and five widgets: Notes at the top right, and Health, Health trend, Watch feeds news and the Garden. With the Docker socket mounted, a card in the middle of the screen then offers the apps running on this server as bookmarks, once the guide, the tour and any corner card are out of the way ([§15.10](#1510-apps-it-finds-on-its-own)). The inbox starts with three example links, none of them on the page, to read, keep, promote or throw away; they do not count in the number on the **Inbox** button ([§13](#13-inbox)).
5. **Your own bookmarks.** Import your browser's bookmark file under **Config → Data & backups** ([§20](#20-data-backups-and-import)), or add them with **+** and **&** ([§5](#5-adding-bookmarks)).
6. **Config.** Press **`,`** or click the gear. Config is a view inside the dashboard; **`Escape`** takes you back.

**The first hour.** Split your bookmarks across a few pages, give the ten you open daily a shortcut, and switch on link checking under Config → Monitoring → Checks. Everything else can wait until you know what you want.

<details>
<summary>📷 Screenshot: a new install on its first launch, full page</summary>

<p align="center"><img src="screenshots/manual.md/02-first-launch.jpg" alt="The dashboard of a new install after the first question: the example links in Today, Development and Docker, Notes at the top right, and the Quick start bar at the bottom of the screen" width="860"></p>

</details>

<p align="center"><img src="screenshots/manual.md/02-first-screen.jpg" alt="The first screen of a new install: Welcome, the language at the top right, How do you want to start, Keep these example links, Start with an empty page, three ready-made pages and Import my bookmarks" width="760"></p>
<p align="center"><sub>The one question a new install asks.</sub></p>

<sub>[↑ Contents](#table-of-contents)</sub>

---

<a id="3-core-concepts"></a>

## 3. 🧠 Core concepts

> [!NOTE]
> **In short:** everything is a page, a category on a page, or a bookmark in a category. Links you have not filed wait in the inbox, and five views share one browser tab.

<a id="31-pages"></a>

### 3.1 Pages

A **page** is a separate set of categories and bookmarks, such as Work, Home or a project. Each page has a name, an optional emoji and an optional colour dot. Switch with **`1`–`9`** (and **`0`** for a tenth page), **`Shift + ←/→`**, the page switcher in the header, or the pages panel (**`Shift + P`**). A page remembers where you were scrolled.

<a id="32-categories"></a>

### 3.2 Categories

A **category** is a section on a page. It has a name, an optional icon, a sort (manual, A–Z or Recent) and can be spread across several columns. Category names are unique per page; the same name on two pages is two categories. Bookmarks without a category collect under *Other* at the end of the page.

<a id="33-bookmarks"></a>

### 3.3 Bookmarks

| Field | Purpose |
|-------|---------|
| **Name** | The label. A bookmark without a name shows its host name. |
| **URL** | The address (http or https; private addresses only when allowed) |
| **Page / Category** | Where it is filed |
| **Tags** | Free labels, stored in lower case |
| **Shortcut** | One or two letters that open it from the dashboard |
| **Note** | Plain text, searchable |
| **Pinned** | Keeps it at the top of its category |
| **Icon** | Fetched automatically, or set by hand |
| **Availability checking** | **Off**, **Periodic** or **Monitor**; see [§12](#12-checks-health) |

nextDash also records when a bookmark was added and last changed, how often it was opened and when last, and its preview (title, description, image) and health.

<a id="34-the-inbox"></a>

### 3.4 The inbox

The **inbox** holds links you want to keep before you know where they belong. It is a list of its own, not a page. A new install starts with three example links in it, so there is something to triage. **Keep** sends a link to **Bookmarks → Unsorted** rather than filing it, for a link worth holding on to with no page yet. See [§13](#13-inbox).

<a id="35-views"></a>

### 3.5 Views

The dashboard has up to six views: the **dashboard grid**, the **Bookmarks view**, the **inbox**, the **Containers view**, the **Glances page** (once it is set up) and **config**. They are all part of one page, so switching never reloads. **`Escape`** backs out to the dashboard grid, and the browser's **Back** button returns to the view you came from. Changing a filter inside a view is not a history step.

This manual calls the page of categories and widgets the **dashboard grid**, to keep it apart from the **Bookmarks view**, the library of every bookmark, with its own rail, list and side panel ([§11](#11-the-bookmarks-view)).

<p align="center"><img src="screenshots/manual.md/03-concepts-diagram.svg" alt="A page holds categories and each category holds bookmarks. Beside it, the inbox is a list of its own: triage files a link on a page, and Keep sends it to Bookmarks, Unsorted. Under both, six views (dashboard grid, Bookmarks view, inbox, Containers, Glances and config) share one browser tab, and the dashboard grid and the Bookmarks view show the same bookmarks in two ways" width="720"></p>
<p align="center"><sub>How the parts fit: pages hold categories, categories hold bookmarks, the inbox waits beside them, and the views are ways to look.</sub></p>

<sub>[↑ Contents](#table-of-contents)</sub>

---
<a id="4-the-dashboard"></a>

## 4. 🖥️ The dashboard

> [!NOTE]
> **In short:** the dashboard grid is your start page: a header with clock, weather and page switcher, then categories and widgets in columns. Bookmarks, Inbox, Containers and config are icons in the header.

```
┌───────────────────────────────────────────────────────────────────────────┐
│ It's 09:12 · Thursday     1 2 3 +  home bookmarks inbox containers config │
│ Leiden, rain, 16°C                          page switcher, then the views │
│ Home                                                                      │
├───────────────────────────────────────────────────────────────────────────┤
│ // today (15)          // other              // weather                   │
│    bookmark rows          bookmark rows         widget                    │
│                                                                           │
│                    [ + ] [ > ]  <- action buttons                         │
└───────────────────────────────────────────────────────────────────────────┘
```

<p align="center">
  <img src="screenshots/manual.md/04-dashboard.jpg" alt="The dashboard: the header with the clock, weather and page switcher, and categories and widgets in three columns" width="860">
</p>
<p align="center"><sub>The dashboard: header with clock, weather and the page switcher, then categories and widgets in columns.</sub></p>

<p align="center"><img src="screenshots/manual.md/04-dashboard-anatomy.svg" alt="A schematic of the dashboard with six numbered parts: 1 the header with the clock, date, weather and page name; 2 the page switcher; 3 the destination icons with count badges; 4 categories of bookmark rows; 5 widgets, drawn with a green outline; 6 the action bar, a column of buttons on the right edge" width="720"></p>
<p align="center"><sub>The parts of the dashboard grid, numbered as in the list under it.</sub></p>

<a id="the-header"></a>

### 🧭 The header

<p align="center"><img src="screenshots/manual.md/04-header.jpg" alt="The header: the time, date and weather on the left with the page name under them, and the page numbers and destination icons on the right" width="860"></p>
<p align="center"><sub>The header: the home bar, clock, weather and page name on the left; the page switcher and the destinations on the right.</sub></p>

The header has three zones.

- **Far left: the home bar** (**v1.35.1**). The narrow bar left of the clock opens the first page on the dashboard, from any page or view, and scrolls to the top. `Tab` and `Enter` work on it too, and a phone does not show it. It is on by default; **Config → Appearance → Header → Show the home bar** switches it off.
- **Left: clock, weather and name.** The time and date, the weather line, and the name of the page or view (*main*, *config*). Click the date for a week overview; a **Calendar URL** (Appearance → Date & weather) adds an *Open calendar* link. **Clock and weather** chooses where they stand: beside the view name (the default), in a column of their own, or on their own line with the name underneath. A fourth placement, **Large clock, greeting beside it**, draws the time large with a greeting that follows the hour (*Good evening, Jordi*); **Your name**, in the *Greeting* group under Appearance → Date & time, is the name in it, and empty means a greeting without one. **Greeting style** (**v1.36.0**) in the same group is **Lively** by default: beside the large clock it wishes you a happy birthday (**Your birthday**, written month-day, for example `03-14`), marks the day nextDash was installed, Christmas and New Year and the first snow of the season, and says something different on Friday evenings, Monday mornings, weekend mornings and late nights. **Classic** brings back the plain good morning, afternoon or evening. The quick start asks for the name once. In that placement the weather is large too: beside the rule stand the weather icon and the temperature in big type, with the day and *place · condition* in two small lines next to them. In a narrower header the place and condition go first (under 1300 px), then the greeting and the day (under 1050 px); the icon and the temperature stay.
- **Middle: the page switcher.** See [below](#the-page-switcher).
- **Right: the destinations.** **Dashboard** (⌂), **Bookmarks** (a badge for a broken link or another problem), **Inbox** (an unread count), **Containers** (a badge for updates waiting) and **config** (the gear). Each destination can be switched off; its key keeps working. There is no Health icon: its badge and its list live on the Bookmarks icon now. At the far right stands the **notifications bell** ([below](#the-notifications-bell)).

**Button style** draws the header controls plain (underlined when current) or each in its own box. As the window narrows, the header folds its parts away in a fixed order, so the switcher and the destinations stay reachable. On a phone (under 768 px) the notifications bell is not drawn; a tablet and a desktop keep it.

<p align="center"><img src="screenshots/manual.md/04-header-clock.jpg" alt="The header with a large clock reading 21:46, the greeting Good evening, Jordi, the date and weather, the page tabs, and the notifications bell with a count at the right" width="860"></p>
<p align="center"><sub>The large clock with its greeting; the bell is the last button on the right.</sub></p>

<a id="the-notifications-bell"></a>

#### 🔔 The notifications bell

What needs you waits in the bell instead of popping up over your work: questions about privacy and maintenance, urgent notices and outages, the note that an update was installed or that a new release is out, the weekly digest, a pile of kept links, and two tips a day, and the failed background jobs of an Immich status widget on screen. Rows are grouped (*Health*, *Watch feeds*, *Clean up*, *System*, *Privacy*, *Tips*), each with the button that answers it. Each row shows on its right how old it is (*5 min ago*, *2 days ago*); the time starts over when the row gets worse, and a row that only shrinks keeps its age. New news from the feeds you watch is one row, *N new from M watched feeds*, that is updated in place and goes when the news is read or has expired. **Mark read** clears a row, **No** answers a question for good, and **Mark all read** clears the lot. A tip has a button to the place it is about: Config, the Inbox, the Bookmarks view, Containers, the tag cloud or the palette.

<p align="center"><img src="screenshots/manual.md/04-bell.jpg" alt="The notifications bell open: a Watch feeds row, 9 new from 5 watched feeds, a Clean up group with two questions, each with Start and No, and a Tips group with three tips; every row shows its age on the right" width="860"></p>
<p align="center"><sub>The bell, open: one row for new watched news, and the age of each row.</sub></p>

The bell shakes and pulses for something new, with a short three-note tone (news from watched feeds has a softer two-note chime of its own); while anything is still unread the badge pulses once a minute and the bell shakes and pulses once an hour, without a tone; **Bell sound for new notifications** under Config → Behavior switches the tone off, and **Bring back dismissed notifications** there puts every answered row back.

**A widget for a service you use.** When a bookmark points to a service on your home network that nextDash has a widget for, such as Jellyfin, Sonarr or Home Assistant, and no page has that widget yet, a quiet row offers it. **Add the widget** opens the connect screen with the address filled in; nothing is added until you finish it. There is one service at a time and a new one at most once a week. **No** is for that service and for good.

**Shall nextDash keep an eye on this one?** When you have opened a service on your home network five times or more and nothing checks it yet, a quiet row offers to monitor it. **Yes, monitor it** switches monitoring on for that bookmark, on the usual interval; you change it later like any other monitor. There is one service at a time and a new one at most once a week. **No** is for that service and for good.

<details>
<summary>📷 Screenshot: the two offers in the bell</summary>

<p align="center"><img src="screenshots/manual.md/04-bell-offers.jpg" alt="The bell with two rows: You open Paperless often, with Yes, monitor it and No, and Sonarr also has a widget for your dashboard, with Add the widget and No" width="420"></p>

</details>

An outage reaches the bell as soon as a check finishes, without waiting for the next refresh. An urgent row such as an outage always rings, even inside the five-minute pause that holds back quiet rows, and it rings once however many tabs are open. The browser tab says so too: while a monitored bookmark is down, the title starts with a red dot and the number (`🔴 2`), the favicon gets a red dot with the count (9+ above nine) and an installed app's icon shows the number as a badge. The red dot takes the place of the purple news dot. It goes away when the bookmark is up again or Health is switched off. A timer that ends while the tab is hidden puts a ⏰ in the title too, and turns the favicon dot green when nothing else needs the red or purple one. The timer's chime is its own, so its bell row shakes the bell without a second tone.

<a id="the-page-switcher"></a>

### 🔢 The page switcher

| Style | What it looks like |
|-------|--------------------|
| **Numbers beside the destinations** (default) | `1 2 3 4 +5` |
| **One segmented control** | The pages as one joined control |
| **Plain text, underlined** | The page names as tabs |
| **One button with a list** | The current page, with a list of the rest |

<p align="center">
  <img src="screenshots/manual.md/04-page-switcher.jpg" alt="The page switcher: the page numbers 1 to 3, then the Dashboard, Bookmarks, Inbox, Containers and config icons, two of them with a count badge" width="560">
</p>

**Page tabs shown before "+N"** (3–9, default 4) sets how many pages show before the rest fold into a **+N** list. Every page keeps its digit key. **Show page names in tabs** and **Show the dashboard title** sit in the same group. Double-click a page tab to rename it and give it an emoji and a colour dot.

`:switcher`, `:maxtabs` and `:buttonstyle` change these from the command palette.

<a id="the-action-buttons"></a>

### 🎛️ The action buttons

| Button | Key | Opens |
|--------|-----|-------|
| Add | `+` | The full bookmark form |
| Search | `>` | The search panel |
| Commands | `:` | The command palette |
| Finders | `!` | Finders |
| Tag cloud | `/` | The tag cloud; pick a tag to open its tag view |
| Recent | `*` | Recent bookmarks, from every view |
| Pages | `Shift + P` | The pages panel |
| Fold all | `.` | Folds or unfolds every category and widget |
| Cheat sheet | `?` | The cheat sheet |
| Edit | `Shift + E` | Edit mode ([see below](#edit-mode)) |
| Theme studio | `Shift + A` | The theme studio ([§17.1](#the-theme-studio)); last in the bar, and left out on a phone |

Every button is on to begin with. Switch the ones you do not want off under **Config → Appearance → Action bar**. Hiding a button leaves its key working: `+` adds a bookmark, `>` opens search, `?` the cheat sheet. With every button off, the surround disappears too.

**Where the fixed buttons stand.** A fresh install puts the bar in **a column on the right** that slides into the edge after **2 seconds**, so the page has it out of the way until it is wanted.

| Position | Behaviour |
|----------|-----------|
| **In a column on the right** (default) / **on the left** | A vertical column along that edge; the page moves aside to make room. |
| **In a dock at the bottom** | Centred at the bottom. |
| **In the header** | Beside the destinations. **Action buttons shown before "+N"** (default 2) folds the rest behind one control whose menu lists each action with its key. |
| **Behind one menu in the header** | One control; every action is in its menu. |

<img src="screenshots/manual.md/04-action-buttons.jpg" alt="The action buttons in a column along the right edge, each with its key on a small chip" width="74" align="right">

**How it is drawn.** In the new look the bar is a handle on the screen edge, drawn in the surface of the theme's material, with the mark of its head and a hairline between its groups ([§17A](#17a-the-new-look)). A docked bar stands apart from the cards it slides over: a layer of the surface colour goes over the material's paint, with an edge that leans to the accent. A button that is on is filled with the accent, as the lit view in the header is.

**A bar that slides away.** **Slide a docked bar away after loading** takes *always in view*, 2 (default), 5, 10 or 30 seconds, and applies to the three docked positions. The delay counts after a load and after you used the keyboard. The bar comes back when the pointer rests for a moment anywhere along that edge (or on its handle), or when focus moves into it; a quick pass on the way to the Dock or the scrollbar leaves it away. Called back with the mouse, it slides away shortly after the pointer leaves it, whatever the delay is. Brought back with **`'`** or **`Shift + O`** it stays until you press the key again, or until the pointer has passed over it and left. From then on the delay runs as usual. Switching page or view leaves it where it is. A bar in use (the pointer over it, the keyboard in it, or a menu of its own open) never leaves while you are using it.

While it is away, a small **handle** stands on that edge, so the place it came from stays visible. It grows and brightens as the pointer comes near, and a click on it brings the bar back. There is no handle for a bar in the header or behind the menu, and none on a touch screen, where nothing hovers.

**The keys.** **Show the key on each button** adds a key chip to every button. It starts **on** for a new install and **off** on a dashboard that already existed, because a bar of eleven chips is a lot to meet on upgrade. With the chips off, resting on a button for a moment shows that button's key beside it, so the key is still there to find.

**Buttons that come into view.** **Animate the buttons as the bar appears** is off to begin with. Its cards offer five styles: **Swell** (each button grows past its size and settles back, left to right), **Swell from the middle**, **Swell together**, **Unfold** (the bar opens and the buttons pop in) and **Accordion** (the bar opens from the middle and the buttons pop out to both ends). Point at a card, or move the focus to it, and its small bar plays that style; pick one and the real bar plays it at once. From then on it plays each time the bar comes into view: after a load (once no window, card or tour covers the screen) and each time it comes back from the edge it slid into. With reduced motion set in your system, the buttons simply appear.

`:buttons` and `:maxactions` change these from the command palette; `:buttons theme` switches the theme studio button.

The **★** button in the bottom-right corner opens the release notes. It is left out on a window as narrow as a phone; `:whatsnew` and Help still open them.

<a id="edit-mode"></a>

### ✏️ Edit mode

Edit mode changes the dashboard itself without a trip to Config: names, icons, widths, views, sorting and a widget's settings, all in a panel beside the page.

**Switching it on.** Press `Shift + E` (whatever is selected), click the pencil in the action bar, type `:edit mode`, or pick **Edit in panel…** in the right-click menu of a category or widget, which also chooses that block. `Esc` or `Shift + E` switches it off. The mode is for computers and tablets with a wide window; a phone layout never enters it. **Show the edit-mode button** under Config → Appearance → Action bar hides the pencil; the key keeps working.

**While it is on.** A bar at the top says so. A click on a bookmark selects its block instead of opening it, the grid's bare letters, arrows and `Enter` are left alone, and the link preview card stays away and comes back afterwards if you have it on. Clicking a page tab still switches page, and the panel shows that page. `Esc` goes from the inside out: a dialog or menu first, then a field in the panel gives the focus back, then the mode ends.

**Show on.** A category, widget or collection can show everywhere, on desktop only or on the phone only; the panel and the **⋯** menu of the block offer it ([§23](#show-on)). A block hidden on this screen stays on the grid while edit mode is on, dimmed and labelled *Hidden on desktop* or *Hidden on phone*.

**Show on pages.** A widget's panel also has *Show on pages*: *This page* or *Every page*. On *Every page* each other page gets its own copy of the widget, which you move, resize, hide or limit to a screen on that page like any widget; the name and the settings are shared, so a change on one page shows on all of them. *Delete* takes a copy off that page only. Setting it back to *This page* removes the copies from the other pages, and a page you add later starts with them. A stack stays on its own page, and a widget that is on every page has no *Move to page*. See [§16.2](#162-adding-and-arranging).

**The panel.** It opens at the right when you click a block, drawn like the side panel of the views, and the grid gives way. Changes are saved as you make them; `Esc` in a text field puts the old text back.

| You select | The panel offers |
|------------|------------------|
| A category | What is in it (bookmarks, opened this week, broken), then name, icon, width (one column or spread), view (rows or tiles) and sorting; buttons **Add bookmark**, **Move to page…** and **Delete** |
| A widget | Its type and what it shows, the main things set on it, then name, width and state; buttons **Settings…** (the sheet of Config → Widgets over the dashboard, with the same fields), **Move to page…** and **Delete** |
| A page | How many categories, bookmarks and widgets it has, then name, emoji and colour; buttons **Add category** (on the page in view) and **Delete page** (every page but the first) |

The buttons do what the right-click menu of the block does, with the same question before a delete. A width that cannot be chosen is greyed out and says why under the field: spreading needs a limit on items per category (Config → Appearance), at least two columns, and a layout that is not locked. A category or widget that is deleted somewhere else clears the panel, and the panel says so.

<p align="center"><img src="screenshots/manual.md/04-edit-mode.jpg" alt="The dashboard in edit mode: a bar at the top, a dashed outline on every block, the Code category chosen and its panel at the right with its figures, then name, icon, width, view and sorting, and the buttons Add bookmark, Move to page and Delete" width="860"></p>
<p align="center"><sub>Edit mode with the Code category chosen: its panel opens at the right.</sub></p>

<p align="center"><img src="screenshots/manual.md/04-edit-mode-widget-sheet.jpg" alt="The settings sheet of a widget opened over the dashboard from the edit panel: Connection, Display and Advanced" width="700"></p>
<p align="center"><sub><b>Settings…</b> on a widget opens its sheet over the dashboard.</sub></p>

<a id="the-grid"></a>

### 🗂️ The grid

<img src="screenshots/manual.md/04-category-header.jpg" alt="A category header: the // mark, an icon and the name, then the ⋯ sort menu, the count of 3 bookmarks, the fold arrow and a + for a new category" width="364" align="left">

Categories and widgets stand in columns: as many as **Columns per row** allows and the window has room for, and one on a phone held upright. Each category header shows `//`, its name with an icon if you gave it one, a count, and chips for sorting (manual, **A–Z**, **Recent**), a **+** to add a category and a **⋯** menu. Click the header to fold the category. A spread category shows **↔ N** with the number of columns it takes. Smart collections (*Today*, *Recently opened*, …) and custom collections appear as groups among your categories. A widget's header is told apart from a category's: its title sits on a lighter strip with a line under it, and its handle is a small panel where a category has `//` ([§16.3](#163-on-the-dashboard)).

<img src="screenshots/manual.md/04-bookmark-row.jpg" alt="A bookmark row: the site icon, the name Encyclopedia and its shortcut WIKI on a chip" width="360" align="right">

A bookmark row shows its icon, name, optional tags, the shortcut letters and, when checked, its status and ping. How the row looks is set under **Appearance → Rows** ([§17](#17-appearance)).

**A key legend** under the grid shows the keys in four lines (the cursor, finding things, going somewhere, acting on a bookmark), on the dashboard view only. The keys that assume you use the keyboard appear at your first cursor move. `Shift + H` switches the legend off and on, and so does Behavior → Keyboard & search. It is on for new installs. A phone or tablet without a mouse shows no legends, here or in any view: a finger cannot press the keys they name.

**The mode strip.** Beside the page name a small strip says what your keys do right now: *Search* while you can just type, *Cursor* with the letters for the bookmark under the cursor, the number of ticked rows, *Edit mode*, or a `g` waiting for its digit. In the other views it says whether the keys browse. With the cursor on a bookmark it suggests up to four keys: one or two that fit the row (it is down, unfiled, untagged, pinned or a video), one that changes with every row, and one you have used less than the others; `Ctrl/Cmd + Z` comes first while a pin or a move can be undone. The strip fades after two seconds without a key. It sits on the page name's line in the classic clock layout and is not drawn below 900 px. `Shift + S` switches it off and on, with a toast, and so does **Show the mode strip** under Behavior → Keyboard & search. A one-time note points it out, with **Got it** and **Turn it off**. Which keys you have used is counted in this browser only.

**Occasional tips.** Tips do not pop up over your work. Two keyboard tips a day wait in the notifications bell ([§4](#the-notifications-bell)), a new pair each calendar day whether or not yesterday's were read, never one you have already read, each with a button to the place it is about. **Show occasional keyboard tips** (Behavior → Notifications & tips → Tips and tours) turns them off.

**Keys you learn while you click.** Do the same thing with the mouse for the fifth time, such as opening the search, switching to a page or pinning from the right-click menu, and one short tip names the key that does it too. It comes once per action and never again. The same switch turns it off.

<p align="center"><img src="screenshots/manual.md/17-onboarding-tips.jpg" alt="Config, Behavior, Notifications and tips, the Tips and tours group: the switch Show occasional keyboard tips and the switch Mark tours you have not seen" width="760"></p>

**Tours start when you ask** (**v1.35.0**). No tour opens by itself, on a new or an existing install. A tour plays from a view's **Tour** button, `:tour`, `Shift + K` for the dashboard, its Quick start step, Config → Help → Inbox → **Guided tours** (every tour, *Seen* or *Not seen*, with **Start**) or the Onboarding list. A dot on a **Tour** button says you have not seen that tour; it goes once you have seen it or visited the view three times (counted per browser). **Mark tours you have not seen** (the same group) switches the dot off, as does switching off the keyboard tips. A tour closes with its view.

<a id="corner-cards"></a>

**Notices.** What nextDash wants to offer or tell you waits as a row in the notifications bell ([§4](#the-notifications-bell)) rather than appearing over your work. In the bell, **No** answers an offer (it comes back only when there is more to show) and **Mark read** clears a tip. The few offers that need an answer on the spot, such as the apps found on your Docker host, also appear as a card in the bottom-left corner, one at a time, which can be dismissed with the **×**. The theme studio hint, *Updated from … to …*, the Inbox extension invitation and the image-update invitation wait in the bell as well; the switches in Config still turn them off.

- **Link review**: *10 links to review* once five or more bookmarks need a decision. **Start** runs a session over the worst ten ([§11.7](#117-work-through-and-the-header-band)); **No** puts it away until more links need a decision.
- **Kept links**: ten or more links you kept have waited over a month in **Unsorted**. **Open Unsorted** shows them; the card never files or deletes anything.
- **Tag suggestions**: a round of tag review when there is something worth accepting ([§10.4](#104-tag-suggestions)).
- **Clock and weather**: asks for a town, a clock and a unit when no location is set.
- **Install count**: says once that the daily count of installs is on, what leaves the server, and offers **Turn it off** ([§24.7](#247-what-nextdash-contacts)). It waits two days after the analytics question, so the two privacy cards never arrive in one visit.
- **Moving blocks**: once, a see-through copy of the first category glides to its next place to show that blocks can be moved, and a card under its `//` offers **Try it**. The first time you pick a block up, a card beside the landing box lists the keys until **Got it**.
- **Theme studio**: a row in the bell, *Not happy with how it looks? Press Shift+A to open the theme studio.* Shown once; a new install is shown it after its first day.
- **Image updates**: a row in the bell, from the third visit to the Containers view: *Check images for updates?* names where to switch on the daily check (Config → Containers → Updates), which sends requests to the image registries. It comes back in 30 days until you do. Nothing updates by itself ([§15.5](#155-actions-and-updates)).
- **Re-check links**: *Last link check was 9 days ago* when the newest check is a week old or more and re-checking in the background is off. **Re-check now** runs the checks, **Every day** switches the background re-check on at 24 hours, and **Not now** brings it back tomorrow and **Remind me in 30 days** puts it away.
- **Browser extension**: a small card at the top right, under the bell, with a button for the Chrome Web Store and one for Firefox Add-ons. It stays until you open a store or close it. A tip in the bell and a panel in Config → Overview have the same two links. If you have saved a page with the extension before, the card also asks you to remove a copy you loaded by hand, and the tip stays away. Neither shows on a phone or in the demo ([§22](#22-browser-extension-and-capture)).
- **Updated**: a row in the bell after an upgrade, once the release notes are closed: *Updated from v1.21.0 to v1.22.0. The notes are under the ★ button.* It reports what happened and never asks anything; it comes once per version and not on a new install.
- **Others**: browser notifications, the theme studio and the tour of what moved.

Each review card has a switch under Behavior → Notifications & tips, the four above included (*Offer image update checks*, *Offer to re-check links*, *Offer the browser extension*, *Show what changed after an update*) and *Offer to review tag suggestions*. The same place lists the cards (kept links, the theme studio, tag suggestions, health review, the install count, the weekly digest and analytics), each with **Answered** or **Not shown yet**, and **Show again** brings an answered one back the next time its moment arrives.

<a id="the-link-preview-card"></a>

### 🃏 The link preview card

Hovering a bookmark (or pressing **`v`** on the selected row) opens a card in a fixed order:

1. **What the page is**: icon, title, one address and a status pill.
2. **What it says**: image, description, publisher, author and date where the page declares them, your note and tags. A bookmark that is a video (YouTube, Vimeo, Dailymotion, or a file that ends in `.mp4`) carries a small **▶** on the corner of its icon (beside the name when icons are off), and the card opens on the thumbnail with a play button over it.
3. **What you know about it**: last check and ping, uptime, certificate expiry, opens and last opened, shortcut and location.
4. **What belongs with it**: up to three of your other bookmarks that go with this one, each with the reason on hover ([Related links](#related-links)).

The card is not shown in the phone layout (a window narrower than 768 px); it comes back when the window widens.

The page's picture stands on the left of the card, beside the text.

<img src="screenshots/manual.md/04-preview-card-news.jpg" alt="The preview card of a bookmark with news: a photo, the meta line 3 new, 22 min ago with a pager 1 / 3, the headline, a short lead, two equal buttons Open reader and Open page, and the site and its tag on one line" width="360" align="right">

**A bookmark with news** ([§14](#14-watch-feeds)) gets a different card: it leads with the newest item (its photo, its headline and a short lead), with two equal buttons, **Open reader** and **Open page** (the item's own page). When the site has more than one new item, a pager (`‹ 1 / 3 ›`) pages through up to three. The site's own picture and description do not sit beside it, and the card is about 420 px high instead of 770.

<img src="screenshots/manual.md/04-preview-card.jpg" alt="The link preview card of a bookmark: picture, description, a tag, when it was last opened, its shortcut and where it lives" width="408" align="left">

A row with nothing to say is left out. **Config → Appearance → Previews** offers **Off**, **On hover** (default) and **Keyboard only**, a hover delay (400 ms on a new install; an install that already had one keeps it), and a checklist of rows. On hover the card opens beside the row when nothing stands there, else under it, so it does not cover the category next to it. The player is the **Video player** row in that list. `v` works in every mode and keeps the card open with **Copy**, **Refresh** and **Edit**.

**Playing a video.** Nothing reaches YouTube or Vimeo while you hover: the poster is the picture your own server already fetched, and the player is built when you press it. From the keyboard, `v` puts the cursor on the play button and `Enter` starts it. `Esc` closes the card and ends the video, and so do the **✕** over the player and a click anywhere else. A click inside the player hands the keyboard to the provider, so `Esc` only works again once your pointer leaves the card.

The picture and the site icon are fetched **by your server** and stored under `data/preview-images/`, so hovering never tells the site you looked. The first hover shows the text at once and the picture a moment later. Untick **Image** and no picture is fetched or stored; set the cards to **Off** and nothing is fetched for them at all. **Data & backups → Icons & previews** caps the stored pictures at 50, 200 or 500 MB and can remove them all. Pictures are left out of backups; they are fetched again when needed.

<sub>[↑ Contents](#table-of-contents)</sub>

---

<a id="5-adding-bookmarks"></a>

## 5. ➕ Adding bookmarks

> [!NOTE]
> **In short:** add a bookmark with one line (`&`), the full form (`+`) or by pasting a URL. The extension, the share sheet and imports bring in more.

<a id="51-quick-add"></a>

### 5.1 Quick add (`&`)

Press **`&`**, type one line, `name | url | shortcut` (shortcut optional), and press **Enter**.

```
GitHub | https://github.com | gh
```

<details>
<summary>📷 Screenshot: quick add with a line typed</summary>

<p align="center"><img src="screenshots/manual.md/05-quick-add.jpg" alt="The quick add line with a name, an address and a shortcut typed, separated by bars" width="860"></p>

</details>

<a id="52-the-full-form-ctrl-shift-a"></a>

### 5.2 The full form (`+`, `Ctrl + Shift + A`)

One bookmark form is used everywhere: the dashboard, the Bookmarks view, the inbox, config and `:new`.

- **`+`** on the dashboard, or the add button.
- **`Ctrl + Shift + A`** from anywhere.

On a screen with a mouse or trackpad the form has two columns. On the left are the fields in the order you fill them in: **address**, **name**, **tags**, **page › category** and the **note**. On the right is the **preview card** (the bookmark as the dashboard will show it), with the **shortcut**, **availability checking** and **pin** under it. `Tab` runs down one column and then the other. On a phone or in a narrow window it is one column, in the same order. It opens with the cursor in the address field, adding and editing alike.

**One read of the page.** When you leave the address field, the page is read once, and that one read fills in the rest:

- **The icon**, with a **✎** on it. **Choose app icon…** heads its menu and opens a search over the app icon sets ([§20.4](#204-icons-previews)), in the page itself so the form no longer clips it; under it come **Upload…**, **Fetch again** and **Clear**. When the sets know the app, up to three suggested icons also show under the address, and one click chooses one. An icon you chose or uploaded, or one the bookmark already had, is kept when the address changes; a fetched one is replaced.
- **A name**: left empty, the name field shows the page's own title, *Suggested from the page · Clear*; a name you typed stays, with *Page: … · Use* under it to take the page's title instead. When the page's title starts with a login word (*Login -*, *Sign in |*) or ends with the site's own name (*- YouTube*), nextDash takes that off before it suggests the title; a small turned arrow at the end of the field brings the page's own title back, and another press the cleaned one. The arrow shows only for a name nextDash chose and you have not touched.
- **The card**: the page's host, its own line and its picture. It says **Reading the page…** while a slow site answers, and **No preview** with **Try again** when the page could not be read; the bookmark saves fine without one.
- **Suggested tags**: chips under the tags field, from the same sources as Tag suggestions ([§10.4](#104-tag-suggestions)). **+** adds one, **✕** turns it down for that site everywhere, and **↻** asks again. Editing a bookmark shows its suggestions straight away, from the words stored for it.

Change the address and the whole read starts again; only the latest one counts.

- **Page › category** is one field. It opens the same list as **Move to…** (`m`), with a filter at the top: type to narrow it, arrows and `Enter` to pick. Its first rows are **New category on …** and **New page…**; after a new page, the form asks for its first category.
- **ⓘ** beside **Tags**, **Shortcut** and the checking choice explains each one.
- **Availability** is the same **Off / Periodic / Monitor** choice as everywhere, with the interval for Monitor. A new bookmark starts on **Periodic**; change that under Config → Bookmarks → **New bookmarks → Availability** (an install that still had Off from before was moved to Periodic once).
- The **shortcut** field warns when a shortcut is taken, and says which letters the grid itself uses.
- **Save** or **`Ctrl + Enter`** saves. **Create + New** saves and clears the form for the next one, keeping page and category.
- **Before it saves**, the form asks: with no page it says a bookmark needs one; with no category it asks **Save without** or **Choose a category**; a link already on another page is named, with **Save anyway**; a link already on the same page is refused, naming the bookmark that has it.
- **The keyboard alone** fills in the whole form: `Tab` walks the fields in order and wraps round inside the form, and `Escape` closes the innermost thing first (the tag list, the icon menu, the page list) and the form last. The dashboard behind it does not scroll.
- On a phone the form leaves out the icon and note fields (existing values are kept), has **Cancel** and **Create** only, and offers no *New page…* or *New category…* ([§23](#23-phones-tablets-and-the-installed-app)).

This same form, titled **Promote bookmark**, is how an Unsorted bookmark from the inbox or the Bookmarks view gets a page ([§11.11](#1111-unsorted-and-promote)).

<details>
<summary>📷 Screenshot: the full bookmark form</summary>

<p align="center"><img src="screenshots/manual.md/05-full-form.jpg" alt="The full bookmark form with an address filled in: name, preview card, tags, page and category, shortcut, availability checking, pinned and note" width="668"></p>

<p align="center"><img src="screenshots/manual.md/05-title-restore.jpg" alt="The bookmark form with the name Radarr suggested from the page, a small turned arrow at the end of the name field that brings back the page's own title, Login - Radarr, and the line Suggested from the page with Clear" width="668"></p>
<p align="center"><sub>The suggested name has the login word taken off; the arrow at the end of the field brings the original back.</sub></p>

</details>

<a id="53-paste-a-url-ctrl-v"></a>

### 5.3 Paste a URL (`Ctrl + V`)

With no field active, paste a URL on the dashboard. A dialog offers **Add bookmark** (`1` or `b`) or **Save to Inbox** (`2` or `i`). While you choose, a card shows what the link is (the site's icon and domain, its title, a line of description and its picture), taken from the same preview the hover card uses; it stays hidden when the site gives nothing to show. Set a fixed answer under **Config → Inbox → Collecting → Paste destination**: *Ask each time*, *Always add bookmark* or *Always save to Inbox*.

<p align="center"><img src="screenshots/manual.md/05-paste-prompt.jpg" alt="The Save this link dialog after pasting an address: the address, the choices Add bookmark and Save to Inbox with their number keys, Remember my choice and Cancel" width="408"></p>
<p align="center"><sub>Pasting an address on the dashboard asks where it goes: the full form, or the inbox.</sub></p>

**Drag a link in.** A link, a tab or an address dragged from another browser window and dropped on a category opens the full form with the address, the title, the page and that category filled in. Dropped anywhere else on the dashboard it goes the way a paste does: the choice dialog, or straight to the form or the Inbox, as you set it. Several links in one drop (several tabs) all go to the Inbox. A drag of your own rows and blocks, a file, a field and every view but Bookmarks are left alone, and *Paste a URL* turned off in Config turns the drop off with it.

<a id="54-other-routes"></a>

### 5.4 Other routes

- **Drag and drop**: a link dragged from another window onto a category ([§5.3](#53-paste-a-url-ctrl-v)).
- **Browser extension**: saves the current tab ([§22](#22-browser-extension-and-capture)).
- **Share sheet and bookmarklet**: save to the inbox from a phone or any browser ([§22](#22-browser-extension-and-capture)).
- **Import**: a browser bookmark file, a CSV file, or a source such as GitHub stars ([§20](#20-data-backups-and-import)).
- **Add bookmark** in the Bookmarks view's toolbar: the same form, on the page the list is filtered to ([§11](#11-the-bookmarks-view)).
- **`:new`** and **`:add`** in the command palette.

<p align="center"><img src="screenshots/manual.md/05-ways-in.svg" alt="Six ways in on one row: quick add, the full form, pasting a URL, the browser extension, the share sheet and bookmarklet, and an import. Arrows lead from each to the same bookmark, which sits on a page and category or waits in the inbox until it is promoted with the same form. The form reads the page once for icon, name, preview card and suggested tags, a duplicate on the same page is refused and one on another page is asked about, and imports skip duplicates. Small dots travel down the arrows" width="720"></p>
<p align="center"><sub>Every way in ends in the same bookmark.</sub></p>

<a id="a-link-you-already-have"></a>

### ♻️ A link you already have

nextDash compares addresses loosely: a trailing slash, a `#fragment`, the case of the host and a default port do not make a link different.

- **Same page**: refused. Two identical rows on one page are never intended.
- **Another page**: you are asked, and told where it is: *"You already saved this on Work · Docs"*, with a link. **Save anyway** keeps the second copy.

The form, quick add and the extension all ask. Imports skip duplicates and say how many.

<sub>[↑ Contents](#table-of-contents)</sub>

---

<a id="6-opening-and-editing-bookmarks"></a>

## 6. 🔖 Opening and editing bookmarks

> [!NOTE]
> **In short:** click a bookmark or press its shortcut letters to open it; the right-click menu and editing in place change it. Usage and recent bookmarks show what you reach for.

<a id="with-the-mouse"></a>

### 🖱️ With the mouse

| Gesture | What it does |
|---|---|
| Click a bookmark | Opens it and counts the open. The row flashes briefly. |
| Middle-click / `Ctrl`-click | Opens it in a new tab, and counts the open |
| Right-click a bookmark | The actions menu. Inside a selection it acts on the whole selection. `Shift` + right-click gives the browser's menu. |
| Drag a bookmark | Reorders it, or moves it to another category |
| Long-press a bookmark (~500 ms) | Edit in place |
| Hover a bookmark | The preview card |
| Click a category header | Folds or unfolds it |
| Long-press or double-click a category header | Renames it |
| Right-click a category header | Add a bookmark, rename, tiles, spread, icon, move, add, delete |
| Drag the `//` in a category or widget title | Moves it: the page holds still and a dashed box shows where it lands. Drop it on the line between two columns to make it wide |
| Double-click a page tab | Renames the page, sets its emoji and colour |
| `Alt`-click / `Shift`-click | Adds to, or extends, a selection |

**Open in new tab** follows Behavior → General; `Ctrl/Cmd + Enter` always opens a new tab.

<a id="the-right-click-menu"></a>

### 📋 The right-click menu

| Item | Key | What it does |
|------|-----|--------------|
| Open in new tab | `Ctrl/Cmd + Enter` | Opens it in the background |
| Copy URL | `Ctrl + C` | Copies the address |
| Share… / Copy name + URL | `s` | The system share sheet where the browser offers one (HTTPS only); otherwise copies name and address |
| QR code | `q` | Shows the address as a QR code, to open it on a phone; drawn in the browser, so the address goes nowhere. **Copy URL** in the window copies it |
| Edit | `e` | Edit in place |
| Pin… / Unpin | `p` | **Pin…** (**v1.36.0**) asks how long: *Until tonight*, *Until the weekend is over*, *For a week* or *Always* ([below](#pin-for-a-while)). `p` pins for good. A bookmark pinned for a while reads *Pinned until …* |
| Feature / Stop featuring | `Shift + R` | Draws the bookmark as a wide card at the top of its category, or puts it back ([below](#featured-bookmark)) |
| Tags… | `t` | The quick tag picker |
| Move to… | `m` | Another category or page |
| Remind me… | `z` | Picks a time to be reminded of the link ([Reminders](#bookmark-reminders)). With one set, the item reads *Reminder: tomorrow 09:00…* |
| Related links… | `o` | The bookmarks that go with this one ([Related links](#related-links)) |
| Add label above | `b` | A label row above this bookmark, where its category is in manual order ([§9.2](#92-categories)) |
| Add to / Remove from Quick launch | `Shift + Q` | Puts the bookmark in the Quick launch panel by hand, or takes it out ([Quick launch](#quick-launch)) |
| Ignore this error · … for 30 days · Report this error again | | Only while the bookmark shows a failure, or has been told not to report one ([§12.4](#124-alerts)) |
| Checking | `c` | Off / Periodic / Monitor |
| Show in list | `r` | Opens the bookmark in the Bookmarks view, with its Health section open |
| Select / Select all in category | `x` / `X` | Starts a selection |
| Delete | `d` or `Delete` | Asks first; undo in the toast; the trash keeps it 30 days |

The menu also opens with **`Shift + F10`** or the **Menu** key, beside the row.

<p align="center"><img src="screenshots/manual.md/06-context-menu.jpg" alt="The right-click menu on a bookmark: open in new tab, copy URL, QR code, edit, pin, tags, move, checking, show in Health, select and delete, each with its key" width="304"></p>
<p align="center"><sub>The right-click menu on a bookmark, each action with its key.</sub></p>

<a id="qr-code"></a>

> [!TIP]
> **A link on your phone.** Select the bookmark and press **`q`**, or pick **QR code** in this menu, then scan the code with the phone's camera. On an inbox row the code holds the item's own link, as Share does. The code is drawn in the browser, so the address is not sent anywhere.

<p align="center"><img src="screenshots/manual.md/06-qr-code.jpg" alt="The QR code window for the Encyclopedia bookmark: the code, the address under it and a Copy URL button" width="392"></p>
<p align="center"><sub>A bookmark as a QR code (<kbd>q</kbd>), ready for the phone's camera.</sub></p>

<a id="pin-for-a-while"></a>

### 📌 Pin for a while

A pin used to stay until you remembered to take it off. **Pin…** in a bookmark's right-click menu (**v1.36.0**) opens a short list under the row, headed *Pin for*: **Until tonight**, **Until the weekend is over**, **For a week** or **Always**. A bookmark pinned for a while also shows in a **Pinned for now** block at the top of the page, and goes back to an ordinary row when the time is up. It keeps its own place in its category too. The menu item then reads *Pinned until …*; open it again to see the choice in force, ticked, and **Unpin** to take the pin off early. Undo in the toast puts it back.

<p align="center"><img src="screenshots/manual.md/06-pin-for-a-while.jpg" alt="The Pin for list under a bookmark: Until tonight, Until the weekend is over, For a week and Always" width="520"></p>
<p align="center"><sub>Pin… asks how long.</sub></p>

<p align="center"><img src="screenshots/manual.md/06-pinned-for-now.jpg" alt="The Pinned for now block at the top of a page with one bookmark in it, above the categories" width="860"></p>
<p align="center"><sub>The Pinned for now block lists what is pinned for a while.</sub></p>

`p` and `:pin` still pin for good; `:pin tonight`, `:pin weekend` and `:pin week` pin the selected bookmark for a while ([§8.5](#85-commands)).

<a id="featured-bookmark"></a>

### 🌟 A featured bookmark

The one link you open ten times a day can stand out. **Feature** (**v1.36.0**) in the right-click menu, or **`Shift + R`** on the selected bookmark, draws it as a wide card at the top of its category, above the pinned rows, with its preview picture, name, description and host. It is the same bookmark: it opens, has its shortcut and menu, and is not listed twice. A category has one featured bookmark; featuring another takes the card from the first. **Stop featuring** in the same menu, or `Shift + R` again, puts it back. Moving it to another category also ends the card. The card keeps its place at the top and cannot be dragged; the rows below it can.

The Launcher layout, which has no room for a card, does not draw one. In a narrow category, and on a phone, the card stacks its picture above the text.

<p align="center"><img src="screenshots/manual.md/06-featured-card.jpg" alt="A category with a featured bookmark drawn as a wide card with its preview picture, name, description and host, above the ordinary rows" width="520"></p>
<p align="center"><sub>A featured bookmark, above the rest of its category.</sub></p>

<a id="bookmark-reminders"></a>

### ⏰ Reminders

A bookmark can carry a time at which nextDash reminds you of it: a page to read tonight, a form to fill in before Friday. Pick the time in any of four places:

- **The menu.** **Remind me…** in the right-click menu, or **`z`** on the selected bookmark, opens a small list: *In 3 hours*, *This evening* (only while it is before 15:00), *Tomorrow* (09:00), *This weekend* (Saturday 09:00) and *Next week*, then a **Pick a date and time** field with **Set reminder**. With a reminder set, the same menu offers **Remove reminder**.
- **The edit form.** The form of a bookmark ([Editing in place](#editing-in-place)) has a *Remind me* button that reads *Reminder: tomorrow 09:00* or *No reminder*. A reminder is written when you choose it, not when you press **Save**, so cancelling the form does not take it back.
- **The palette.** `:remind <when>` sets one on the bookmark under the cursor; `:remind <name> <when>` on a bookmark found by name; `:remind clear` removes it. *When* is `tonight`, `tomorrow`, `weekend`, `next week`, `3h`, `2d`, `1w`, a date (`2026-12-24`) or a day and month (`24 dec`). A lone `:remind` lists the presets.

A small clock on the row shows that a reminder is waiting.

<p align="center"><img src="screenshots/manual.md/06-reminder-menu.jpg" alt="The reminder menu under a bookmark row: In 3 hours, Tomorrow, This weekend, Next week, and a Pick a date and time field with a Set reminder button" width="360"></p>
<p align="center"><sub>Choosing when to be reminded (<kbd>z</kbd>).</sub></p>

When the time comes, the bell ([§4](#the-notifications-bell)) gets one quiet row, *Reminder: Hack The Box*, naming the oldest due reminder and counting the rest (*and 2 more*). Its buttons are **Done** (clears the reminder), **Later** (picks a new time) and **Open** (opens the link); **No**, as on every bell row, puts the row away without touching the reminder. Answering one brings the next into view. The row stays until you answer it; the bell shakes once when it first appears.

<p align="center"><img src="screenshots/manual.md/06-reminder-bell.jpg" alt="The notifications bell open on a reminder row for Hack The Box, with Done, Later and Open" width="392"></p>
<p align="center"><sub>A reminder that has come due.</sub></p>

**Push while nextDash is closed.** Once a minute the server looks for reminders that are due and pushes each one once, as a single combined message when several fall due together. It needs **Enable browser notifications** on a device ([§12.4](#124-alerts)); under **Config → Monitoring → Notifications → Browser notifications**, **Notify when a reminder you set on a bookmark is due** switches it off. A reminder more than a week late (a restored backup, a server that was off) is not pushed, but the bell still shows it. The push is a courtesy: with no device, push off or the push service down, the bell row is still there.

> [!NOTE]
> Reminders on bookmarks are not the *Reminders* of [§12.5](#reminders), which are repeat messages about an outage that is still going.

<a id="related-links"></a>

### 🔗 Related links

Hover a bookmark and its preview card ([§4](#the-link-preview-card)) shows a **Related** row of up to three of your other bookmarks that go with it. Hovering one tells why: *shared tags*, *same site* or *often opened together*. It needs nothing from you; it reads your tags, your addresses and the times you opened things.

<p align="center"><img src="screenshots/manual.md/04-related-links.jpg" alt="The preview card of ArchWiki with its tags and, under Related, three bookmarks that go with it: Linux From Scratch, Proxmox VE docs and Docker docs" width="408"></p>
<p align="center"><sub>The related row on a preview card.</sub></p>

- **Open one** with a click; it counts as an open. **Shift + click** goes to its place on the dashboard instead.
- **From the right-click menu**, **Related links…** opens the same list as a small menu under the row. With the cursor on the row, `o` does the same.
- **From the palette**, `:related` lists the links that belong with the bookmark under the cursor, and `:related <name>` with one found by name. `Enter` opens a link, `Alt + Enter` goes to it.

How it ranks: a tag counts for less the more of your library carries it, so *homelab* on a third of your bookmarks relates nothing by itself and two middling tags together do. The same goes for a site: forty bookmarks on one big site are not each other's relations by address alone, while two on a small one are. The port is part of the site, because on a home network every service answers on the same address. Two opens close together count as a habit only after several such pairs. The same page under `http` and `https`, or with and without `www.`, is the bookmark itself and never shown as its own relation. The hidden Unsorted page is left out.

The row is one of the checklist rows under **Config → Appearance → Previews**, so it can be switched off there.

<a id="editing-in-place"></a>

### ✏️ Editing in place

**`e`**, a long press, or **Edit** opens the bookmark form over the row, with the page dimmed behind it. **Save** or **`Ctrl + Enter`** writes it; **`Esc`** or a click outside closes it, asking first when something changed. While it is open, the grid keys, swiping and paste are paused. Deleting from the form asks first and offers undo.

<p align="center"><img src="screenshots/manual.md/06-edit-in-place.jpg" alt="The edit bookmark form over the dashboard with the cursor in the address field: name, preview card, tags, page and category, shortcut, checking, pinned and note, with Delete, Cancel and Save" width="628"></p>
<p align="center"><sub>Editing in place: the bookmark's own form, opened with <kbd>Shift</kbd> + <kbd>E</kbd>.</sub></p>

<a id="usage"></a>

### 📈 Usage

Every open (from the grid, search, the recent panel or the Bookmarks view) adds one to the bookmark's open count and records the time. This feeds *Recently opened*, *Most used*, *Stale*, statistics and the Bookmarks view's Health tab. Opening the same site from the browser's address bar does not count. The counts are in your data files and travel with backups.

<a id="usage-heat"></a>

### 🔥 Usage heat (`Shift + D`)

To see what you really use, press **`Shift + D`** or type `:heat` (**v1.36.0**). Every bookmark row is tinted by how often it was opened in the last 90 days, counted per page: warm for often, cool for rarely, no tint for never. Hover a row for the count (*5 opens in 90 days*). A small legend, *Often* to *Rarely*, stays on the page with a close button. It is only a view: nothing is saved, and a reload turns it off. The first time, a short note explains it; **Got it** closes it for good. The same key, or **Turn usage heat off** on the legend, turns the tint off.

<p align="center"><img src="screenshots/manual.md/06-usage-heat.jpg" alt="The dashboard with usage heat on: bookmark rows tinted from warm to cool by how often they were opened, and a legend from Often to Rarely" width="860"></p>
<p align="center"><sub>Usage heat on: the rows that are opened most are the warmest.</sub></p>

<a id="recent-bookmarks"></a>

### 🕘 Recent bookmarks (`*`)

A sheet in the middle of the window with what you opened recently, from **every page**, newest first. Each bookmark is a tile, two across:

- a calendar block with the day and month it was last opened;
- the name and its shortcut;
- the weekday and time, and how long ago when it was less than a day;
- its category, or the name of its page when it lives on another page;
- how often it was opened, with a bar against the most opened.

Pointing at a tile shows the full date. Dates follow the app's language.

Ten tiles fit on a page; a pager in the foot says where you are ("11–20 of 34") and has the page numbers. `]` or `PageDown` goes back to earlier bookmarks, `[` or `PageUp` forward again. The arrow keys move from tile to tile, `Enter` opens. **Open shown** opens the tiles on screen in tabs, and **Open last 5** the five newest when they are not the ones on screen. The sheet always opens on the newest page. `:open last 5` opens several at once.

<p align="center"><img src="screenshots/manual.md/06-recent.jpg" alt="The Recent bookmarks sheet: tiles two across, each with a calendar block for the day it was opened, the name and shortcut, weekday and time, its category or page and how often, a pager in the foot and buttons to open what is shown" width="860"></p>
<p align="center"><sub>Recent bookmarks (<kbd>*</kbd>): what you opened last, and how often.</sub></p>

<a id="quick-launch"></a>

### ⚡ Quick launch (`Shift + Q`)

A panel in the middle of the window with the bookmarks you reach for most. It opens three ways, and all three do the same:

- **`Shift + Q`**, with no bookmark under the cursor;
- **the corner button**, an element in the top right corner of the window. It shows only in a window of 992 px or wider with a mouse;
- **circles drawn with the mouse**: move the pointer round in a circle one and a half times (one to three, set in Config). Only a real circle counts: moving from one column to another, an S-bend or rubbing back and forth shows nothing, and the ring appears once nearly a whole circle has been drawn.

The panel holds eight bookmarks (2, 4, 6, 8, 9 or 12, set in **Config → Appearance → Header**) in rows of equal length, under the headings *Yours*, *Pinned* and *Most opened*. While there is room it ends with a **+** tile; once it is full, an *Add a bookmark* button in the foot does the same. The ones you put in by hand come first, then the ones you pinned, then the ones you open most; **Config → Appearance → Header** says which of the last two fill the rest. It works in every view of the app. `Esc` closes it, and so does a click beside it. With the pointer left outside the panel for five seconds it closes by itself (three, five or ten seconds, or never).

**Putting a bookmark in or taking it out** works three ways: the **+** tile opens a picker with a search field; **`Shift + Q`** with the cursor on a bookmark adds it, or takes it out again; and the right-click menu says **Add to Quick launch** or **Remove from Quick launch**. A bookmark you remove from a filled position stays out until you add it again. A bookmark added from another page stays in the panel.

The panel has a search field (*Find a bookmark*). The first time the corner button is on screen, a note at the bottom of the window shows the circle gesture; **More** says the rest. **Customize** opens its settings, **Got it** puts the note away. Where the button is switched off or not drawn, the note never shows; the key and the circles are in the dashboard tour.

<details>
<summary>📷 Screenshot: Quick launch</summary>

<p align="center"><img src="screenshots/manual.md/06-quick-launch.jpg" alt="The Quick launch panel: three bookmarks put in by hand under Yours, six under Pinned and three under Most opened with their number of opens, an Add a bookmark button and the line 1 to 9 opens, Esc closes" width="560"></p>
<p align="center"><sub>Quick launch (<kbd>Shift + Q</kbd>): the bookmarks you added, pinned and open most.</sub></p>

</details>

<a id="hypr-mode"></a>

### 🪟 Hypr mode

**Behavior → General → Opening links → Hypr mode** makes a click open the bookmark in a new browser tab and then close the installed app's window, the way an app launcher works. It pairs with nextDash installed as an app ([§23](#23-phones-tablets-and-the-installed-app)).

<sub>[↑ Contents](#table-of-contents)</sub>

---
<a id="7-keyboard"></a>

## 7. ⌨️ Keyboard

> [!NOTE]
> **In short:** with the cursor on a row, plain letters act on it; `Shift` plus a letter opens a view or a panel; with no cursor, letters search. Keys and help (`?` or `F1`) lists them all. This chapter is the full key map.

With the cursor on a bookmark, its actions are **plain letters**, as in the Inbox: `e` edits, `m` moves, `t` tags, `p` pins, `c` sets checking, `r` shows it in the Bookmarks view, `v` the preview card, `s` shares, `q` shows a QR code, `d` deletes (it asks first) and `f` filters the grid by its tag; `x` ticks and `j` and `k` move. With no cursor on the grid the same letters start a search: `Esc`, or ten idle seconds, hands them back. `Shift` plus a letter never acts on a bookmark; it is a view or panel wherever you are (`Shift + C` is Containers). A small strip beside the page name says what the keys do right now. The right-click menu shows each key, and the cheat sheet (**`?`** or **`F1`**) lists all of them.

**Only shortcuts with Ctrl, Alt or Cmd.** A screen reader, voice control or an extension with keys of its own can collide with single letters. Config → Behavior → Keyboard & search → *Only shortcuts with Ctrl, Alt or Cmd* switches every single key off, and `Shift` plus a letter as well: only combinations with `Ctrl`, `Alt` or `Cmd` still act. Typing in a field works as always, `Esc` and `Tab` always work, and `Enter`, `Space` and the arrows keep working in an open dialog or menu. The cheat sheet then lists only the keys that still work, and the letters on the rows, the key legends, the mode strip, the shortcut popovers on the header and the keyboard tips go away. The cheat sheet itself opens from the **?** button in the header.

**The keys moved in v1.27.0.** An install that was already running before it is told once, in a window with the main moves, which closes when you tick that you have read it and press **Continue**. For a while the old keys still work and say on screen which key replaced them: `Shift + Y` (now `Shift + C`), `Shift + M` with nothing selected (`Shift + E`), `Shift + J` (`q`), `Shift + L` (`s`) and `Shift + Z` (`Shift + H`). A Shift letter that used to act on a bookmark names its plain letter instead. The news of watched feeds moved from `Shift + N` (now the bell) to `Shift + W`; a tip in the bell says so to anyone who watches a feed.

<a id="71-views-and-panels"></a>

### 7.1 Views and panels

| Keys | Action |
|------|--------|
| `1`–`9`, `0` | Go to a page (`0` is the tenth) |
| `Shift + ←` / `Shift + →` | Previous / next page |
| `Shift + I` | Inbox |
| `Shift + B` | The Bookmarks view, the whole list |
| `Shift + U` | The Bookmarks view, on Unsorted |
| `Shift + C` | Containers |
| `Shift + G` | Glances, from every view (once it is set up in Config) |
| `,` or `<` | Config (`Esc` leaves) |
| `Shift + A` | The theme studio |
| `Shift + E` | Edit mode ([§4](#edit-mode)) |
| `>` `:` `!` | Search, commands, finders, from every view |
| `+` · `Ctrl + Shift + A` · `&` | Full bookmark form · from anywhere · quick add |
| `/` | Tag cloud (type to find a tag, `Enter` opens its tag view, `Shift + Enter` stacks) |
| `Shift + T` | The tag view of every bookmark ([§10.2](#102-filtering-by-tag)) |
| `*` | Recent bookmarks, from every view |
| `Shift + P` | The Pages panel (`n` there makes a new page) |
| `?` or `F1` | Cheat sheet |
| `.` | Fold or unfold every category and widget |
| `Shift + N` | The notification center (the bell), and closes it again |
| `Shift + D` | Usage heat: tint every bookmark row by how often it was opened in the last 90 days, and again to turn it off ([§6](#usage-heat)) |
| `Shift + Q` | Quick launch, the panel with your bookmarks ([§6](#quick-launch)). With a bookmark under the cursor it adds that bookmark to the panel, or takes it out |
| `Shift + W` | With no category or widget under the cursor, the news of the feeds you watch (when at least one feed is watched) |
| `'` or `Shift + O` | Slide a docked action bar away or back |
| `Shift + F` | Filter this page in place |
| `Shift + H` | Key legend under the grid off or on |
| `Shift + K` | Play the dashboard tour again |
| `Shift + V` | What's new: the release notes |
| `Shift + X` | Switch whether letters search names or shortcuts (with a bookmark selected, `Shift + X` ticks the whole category) |
| `Esc` | Close the panel; on a bare grid, go to the first page; on the first page, open search |

The Containers view opens with `Shift + C`, its header icon or `:docker`. The Glances page opens with `Shift + G`, its header icon or `:glances`; its own keys are in [§16A.11](#16a11-keys).

`>` `:` `!` and `*` work in every view (the Bookmarks view, the inbox, Containers and config too), not only on the dashboard. A view that uses one of these keys for itself keeps it. Quick add (`&`) and the full form (`+`) stay with the bookmark grid.

<a id="72-moving-on-the-grid"></a>

### 7.2 Moving on the grid

| Keys | Action |
|------|--------|
| `↑` `↓` `←` `→` | Move the cursor. The first arrow key starts it. |
| `k` / `j` | Up / down, once a row is selected |
| `Tab` / `Shift + Tab` | Next / previous bookmark |
| `Home` / `End` | First / last bookmark in the category |
| `Ctrl + Home` / `Ctrl + End` | First / last bookmark on the page |
| `Page Up` / `Page Down` | One screen up / down |
| `g` then `1`–`9` | First bookmark in that category or collection |
| `g` then `p` | First pinned bookmark |
| `G G` | First bookmark on the page |
| `Enter` / `Space` | Open |
| `Enter` on **+ N more** | Show or hide the rest of a long category |
| `Esc` | Clear the cursor; undo a drag that has not saved yet |

With the cursor on a row, a bookmark's own **shortcut** opens it. The letters the grid uses (`g`, `j`, `k`, `t`, `x`) keep their grid meaning; reach a bookmark with such a shortcut through search.

<p align="center"><img src="screenshots/manual.md/07-focus.jpg" alt="The Today collection with the keyboard cursor on its second row, which is lit and outlined" width="384"></p>
<p align="center"><sub>The keyboard cursor on a row; the first arrow key puts it there.</sub></p>

<a id="73-acting-on-a-bookmark"></a>

### 7.3 Acting on a bookmark

| Keys | Action |
|------|--------|
| `e` | Edit in place |
| `v` | Preview card, kept open |
| `m` | Move to another category or page |
| `t` | Tags |
| `d` or `Delete` | Delete (asks first; undo in the toast) |
| `p` | Pin or unpin (**Pin…** in the menu asks how long: [§6](#pin-for-a-while)) |
| `Shift + R` | Feature the bookmark as a card at the top of its category, or stop featuring it ([§6](#featured-bookmark)) |
| `c` | Availability checking: `o` off, `p` periodic, `m` monitor |
| `s` | Share, or copy name and URL |
| `q` | The bookmark as a QR code, to open it on a phone |
| `z` | Remind me of it: choose a time ([§6](#bookmark-reminders)) |
| `f` | Filter the grid by the bookmark's tag |
| `r` | Open the bookmark in the Bookmarks view, on its Health tab |
| `l` | Open its Service overview: health, container, timeline and logs in one window ([§15.13](#1513-the-service-overview)) |
| `o` | The bookmarks related to this one, in a small menu under the row ([§6](#related-links)). `k` stays up, with `j` |
| `b` | Put a label above this bookmark, where its category is in manual order ([§9.2](#92-categories)) |
| `Shift + Q` | Add the bookmark to Quick launch, or take it out ([§6](#quick-launch)) |
| `Ctrl + C` | Copy the URL |
| `Ctrl/Cmd + Enter` | Open in a new tab |
| `t` | Filter the grid by this bookmark's tag |
| `Alt + ↑` / `Alt + ↓` | Move it within its category (manual order) |
| `Shift + Alt + ←` / `→` | Move it into the category beside it |
| `Shift + F10` or Menu key | The right-click menu |

<a id="74-acting-on-a-category-or-widget"></a>

### 7.4 Acting on a category or widget

`Shift + Home` (or `↑` on the block's top row, for a keyboard without Home) steps from the rows up to the header. `↓` goes back to the row, `↑` again goes on to the block above. There:

| Keys | Action |
|------|--------|
| `Enter` / `Space` | Fold or unfold |
| `F2` | Rename |
| `Shift + W` | Spread across columns (on a widget: one or two columns) |
| `Alt + ←` / `Alt + →` | Move the category, widget or collection one place |
| `Shift + Alt + ←` / `→` | Move it to the previous or next page, last in line there |
| `Space` on the `//` | Pick it up: the arrows move the landing box, `W` switches one column and wide, `Enter` drops, `Esc` cancels |
| `Ctrl/Cmd + Z` | Undo the last block move while its notice shows |
| `Delete` | Delete the category (bookmarks are kept) or close the widget |
| `Tab` | Onto the `//`, where `Space` picks the block up ([§9.2](#92-categories)) |
| `Shift + F10` | The header menu |

The arrow keys walk into a widget and through its rows; `Enter` does what clicking the row does. On a row:

| Keys | Action |
|------|--------|
| `Ctrl/Cmd + Enter` | Open the address the row stands for in a new tab, where it has one (the Uptime rows do) |
| `Shift + F10` | The menu for the row and its widget: the row's own action first, then rename, width and close (right-click does the same) |

On a tab of a **Tabs** widget, `←` and `→` move one tab, `Home` goes to the first and `End` to the last. Holding the pointer on a widget's title renames it, as on a category header; a double-click does the same.

<a id="75-selecting-several"></a>

### 7.5 Selecting several

| Keys | Action |
|------|--------|
| `x` | Tick the row and move to the next |
| `X` | Tick the whole category |
| `Shift + ↑` / `Shift + ↓` | Extend the selection |
| `Ctrl/Cmd + A` | Tick everything on screen |
| `Alt` + click / `Shift` + click | Add one / extend with the mouse |
| `Delete` | Delete the selection (one confirmation, undo in the toast) |
| `Esc` | Clear the selection |

A toolbar appears with **Move**, **Tags**, **Pin**, **Checking**, **Open**, **Copy links**, **Re-check**, **Fetch icons**, **Fetch previews**, **Export CSV** and **Delete**, and **Clear selection** to leave. **Fetch icons** and **Fetch previews** read the icon and the page card of every selected bookmark, with a progress bar, and wait when a site asks them to slow down. The tag picker shows a **✓** for tags the whole selection has and *on 2 of 3* for tags only some have. Above them, **Suggested** lists up to three tags the selection is likely to want ([§10.4](#104-tag-suggestions)); a suggestion that fits only some of the rows says *on 1 of 3*, and choosing it tags only those rows. While a selection is open, a plain click clears it instead of opening a bookmark. A bulk change can be undone from its toast for eight seconds, and deleted bookmarks stay in the trash for 30 days.

<p align="center"><img src="screenshots/manual.md/07-selection-bar.jpg" alt="The selection toolbar: 3 selected, then Move, Tags, Pin, Checking, Open, Copy links, Re-check, Fetch icons, Fetch previews, Export CSV, Delete 3 and Clear selection" width="860"></p>
<p align="center"><sub>Three rows ticked: the toolbar acts on all of them at once.</sub></p>

<a id="76-the-cheat-sheet"></a>

### 7.6 The cheat sheet

**`?`** or **`F1`** opens **Keys and help**, with a search field at the top and four tabs. **This page** says where you are, what the page is for, which mode your keys are in and the first steps, each with its key; a step that only moves, opens a view, opens a mode of the search panel or switches an aid on or off has a **Try it** button that closes the sheet and does it. Below the steps it quotes the Help panel for the page, with **Read more →** to Config → Help, the keys of the page with the ones you have not used yet first, and a tip. **All keys** is the cheat sheet itself; **Search modes** explains `>` `:` `!` `#` `*` `=` and `@`; **Learn** lists every tour, the one for this page first. The filter searches all four at once, the Help text included, and jumps to **All keys**. A Help panel's **Keys for this page** opens the sheet on that page, and the **?** in the notifications bell opens it on the bell. While the list runs on below the fold, a small round arrow in its lower right corner bobs; a click scrolls one screen down.

**All keys** opens on the section for the view you are in, and lists more than 250 keys and commands by topic: Navigation, Bookmarks, Widgets, Selecting several, the **Bookmarks view**, the **Tag view**, the **Inbox view** and **Inbox triage**, the **Containers view**, the **Glances view**, the Config view, search modes and every command. The topics stand side by side in columns, and each row names an action. Pick a row (with the arrows or a click) and the **dock** under the list shows the keys that do it; the keys are also read out with the row by a screen reader. The search field finds an action, a key or a section name and ignores spaces, so `shift + c` finds Shift+C. A printable version is linked at the top of Config → Help and at the top of this manual. Keys cannot be rebound.

While a panel is open, the grid behind it does not react. `Tab` stays inside the panel, and `Escape` closes it and puts focus back where it was.

<details>
<summary>📷 Screenshot: the cheat sheet (<kbd>?</kbd>)</summary>

<p align="center"><img src="screenshots/manual.md/07-cheat-sheet.jpg" alt="Keys and help on the dashboard: a filter box, the tabs This page, All keys, Search modes and Learn, where you are, and the first steps, each with its key and a Try it button" width="860"></p>

</details>

<sub>[↑ Contents](#table-of-contents)</sub>

---

<a id="8-search-commands-and-finders"></a>

## 8. 🔎 Search, commands and finders

> [!NOTE]
> **In short:** one panel with three modes: type to search your bookmarks, `:` for commands, `!` for finders that search another site. Filters narrow it, the top row answers sums and a few homelab questions, and it can reach other pages and the web.

Search, commands and finders are three modes of one panel, which opens in the middle of the window like every other dashboard modal (only the theme studio stays docked at the side, so the page it previews stays in view). A rail on its left lists the modes; the one you are in is marked, and a mode your words do not reach is dimmed. `Tab` switches between them.

```
>  search     — your bookmarks, with filters
:  commands   — actions: :theme, :open last 5, …
!  finders    — ! g query → another site
#  tags       — #docker, or tags joined with AND and OR
=  assistant  — ask a question; your latest conversations at a lone =
@  everywhere — search all pages at once
⇧↵ the web    — the same words, asked of a search engine
```

<a id="81-just-type"></a>

### 8.1 Just type

The dashboard's search line is always listening. Letters narrow the list; **`Enter`** opens the top result, **`↑`/`↓`** pick another, **`Ctrl/Cmd + Enter`** opens in a new tab, **`Esc`** closes. Results are ranked by match and by how often you open them. The panel also searches notes and the description nextDash fetched from each page.

Results are grouped by why they matched. **Best matches** (a name, or a word in it, that starts with what you typed) stays open. **Contains “…”** (the letters sit in the middle of a word in the name) and **In tags, note or url** (the address, a tag, the note or the fetched description) fold behind a heading and a count; click a heading to open it. If only one kind matched there is no heading, and if every group is shut the strongest opens itself. An open group shows twelve rows and a *N more* row for the rest. The ranking also remembers which result you picked for the letters you typed, so a word you always type for one bookmark soon puts it first.

<p align="center">
  <img src="screenshots/manual.md/08-search.jpg" alt="The search panel after typing lib and then /: a name search that lists two bookmarks" width="860">
</p>
<p align="center"><sub>Typing on the dashboard opens the search panel; here <code>lib</code> and then <code>/</code>, which turns the same letters into a name search, finds two bookmarks.</sub></p>

Links still waiting in the inbox that match a name search appear in their own group at the end of the results; snoozed ones stay out, as they do in the inbox's own list.

With the panel empty, the first group is **Usually now**: up to three bookmarks you tend to open around this time of day, on the same kind of day (weekday or weekend), going by the last eight weeks. It needs at least three opens in that window per bookmark, only appears when three qualify, is worked out in your browser from your own open history, and stays fixed while the panel is open. Under it, your recent and saved searches show as chips (`←`/`→` and `Enter`).

<p align="center"><img src="screenshots/manual.md/08-search-usually-now.jpg" alt="The empty search panel with a Usually now group of three bookmarks above Commands, Filters and Finders" width="860"></p>
<p align="center"><sub>Usually now: three bookmarks you tend to open around this time of day.</sub></p>

**Actions on a result.** `→` on a bookmark result unfolds its actions under the row: open, open in a new tab, edit, copy the address, show in the list and move to a page. `↑`/`↓` move through them, `Enter` runs one, `←` or `Esc` folds them. On a web result `→` still shows its text beside the list.

<p align="center"><img src="screenshots/manual.md/08-search-actions.jpg" alt="A bookmark result in the search panel with its actions unfolded: Open, Open in new tab, Copy URL, Edit, Show in list and Move to" width="860"></p>
<p align="center"><sub>Right arrow on a result unfolds its actions under the row.</sub></p>

**The keyboard tour.** Until you have seen it, the empty panel also lists *Take the keyboard tour* under a **Keyboard** heading (open from the start in Hypr mode, a closed group otherwise). It never opens by itself. Four steps: just start typing, commands start with a colon, finders search the web for you, and three more single keys: `/`, `*` and `?`. `:tour keyboard` plays it any time, and so does the Tour list in Behavior → Privacy & sync → Onboarding.

<p align="center"><img src="screenshots/manual.md/08-keyboard-tour.jpg" alt="The keyboard tour on its second step, Commands start with a colon: a drawing of the command line with :new and :tag, and the Next and Back buttons" width="520"></p>

**Typing a bookmark shortcut** (Behavior → Keyboard & search) has three answers:

| Setting | What happens |
|---------|--------------|
| **Open the moment it matches** | The bookmark opens as soon as what you typed equals its shortcut. Fastest; can cut off an ordinary word that starts with those letters. |
| **Open after a short pause** (default on a new install) | The shortcut waits until you stop typing, so an ordinary word can carry on past it. |
| **Press Enter to open** | Typing only narrows the list; the shortcut leads it. |

**Switch search mode** (Behavior → Keyboard & search, or **`Shift + X`**) decides whether bare letters look for a shortcut or a name. When no shortcut starts with what you typed, the bookmarks with that name are listed instead, the best one selected: **`Enter`** opens it. Matching filters, such as a tag or a category, stand under the bookmarks. With letters already typed, **`/`** does the same by hand and switches this one search; the letters stay where they are.

**A sum answers itself.** Type `15% of 240`, `2+2*3` or `5 km in mi` and the answer is the top row of the list, written as *expression = answer*. **`Enter`** copies the answer and says *Copied*. Sums use `+ - * / ^ %` and brackets. A conversion reads *number unit* `in` (or `to`) *unit* and covers length, weight, volume, time, data sizes, speed and temperature. It is worked out in your browser by a small parser of its own; nothing is sent anywhere and nothing is evaluated as code. Only what is plainly a sum is answered: a word or a shortcut never is, and neither is a phrase, range, phone number or date such as `24/7`, `20-30`, `06-12345678` or `03-11-2026`. A `-` or `/` counts as an operator only with a space on both sides. The answer shows in the ordinary search, not after `:`, `!`, `@` or a leading `=`, and the row is not counted in your search history.

**Small tools answer too.** The same top row answers a few questions a homelab asks all the time. Each has a word or shape of its own, so an ordinary word or number is never taken for one: `pass` is still a bookmark, `pass 20` is a password.

| Type | Answer |
|------|--------|
| `192.168.1.0/24` | the range, the number of addresses, the usable hosts and the mask of a subnet (IPv4) |
| `255.255.255.0`, `mask 22` | the prefix (`/24`), or the netmask of a prefix length |
| `8096`, `port 22` | the service that uses that port, from a list of about 75 (Jellyfin, Plex, SSH, the Arr apps, Portainer and so on); an unknown number answers nothing |
| `sha256 text`, `sha1 text`, `md5 text` | the hash of the text |
| `base64 text`, `base64 decode text` | the text encoded, or decoded when it was base64 of plain text |
| `urlencode text`, `urldecode text` | the text escaped for a URL, or read back |
| `uuid` | a random version 4 UUID, new at every press |
| `pass 20` | a random password of that length (8 to 128) |
| `timestamp`, `1700000000` | the time now, or the date of a Unix time (ten digits in seconds or thirteen in milliseconds, 2001 to 2100) |
| `chmod 755`, `rwxr-xr-x` | file permissions both ways, with setuid, setgid and sticky |
| `cron 0 9 * * 1-5` | what the schedule means and when it runs next; `@daily`, day and month names and ranges work too |

<p align="center"><img src="screenshots/manual.md/08-search-tools.jpg" alt="The search panel with cron 0 9 * * 1-5 typed: the top row reads cron 0 9 * * 1-5 = at 09:00 on Monday to Friday and lists the next three runs, wrapped over two lines" width="860"></p>
<p align="center"><sub>A cron line explained, with when it runs next.</sub></p>

**`Enter`** copies the answer; for a cron line it copies the schedule itself, ready for a crontab. A password or UUID is made in your browser with `crypto.getRandomValues`, and the hashes are worked out on the page, so nothing is sent anywhere and it works on a plain-http address. A `/` after a whole IPv4 address, or after `mask `, is part of the subnet; anywhere else it still switches search mode.

**The panel helps you type a tool.** The first letters of a tool's word (`cr`, `sha`) put a hint under the bookmarks with its shape. The word followed by a space, or a command that does not work yet, puts working examples on top: pick one with `Enter` or a click and it is filled in, and the answer follows. A whole IPv4 address offers `/24`. A bare word such as `pass` or `port` is only offered under the list, so `Enter` still opens a bookmark of that name.

<p align="center"><img src="screenshots/manual.md/08-search-tools-help.jpg" alt="The search panel with cron and a space typed: three examples (cron 0 9 * * 1-5, cron */15 * * * * and cron @daily), each with the shape cron minute hour day month weekday under it" width="860"></p>
<p align="center"><sub>Examples to pick from while you type a tool.</sub></p>

**Paste into the panel.** `Cmd + V` or `Ctrl + V` puts the copied text into an open panel, on one line, as if you had typed it, so a cron line or a hash from elsewhere can be explained or checked. With the panel closed, a pasted link still goes to quick-add ([§5.3](#53-paste-a-url-ctrl-v)).

If an answer cannot be put on the clipboard, a message says so and shows the text, so it can be taken by hand.

**Behavior → Keyboard & search** also holds fuzzy suggestions for near-misses, *include finders in search*, *keep search open when empty* and the search hint. *Search unsorted bookmarks* (on by default) lets search reach links kept on **Bookmarks → Unsorted** ([§11.11](#1111-unsorted-and-promote)); they stay out of every other list.

<a id="82-filters"></a>

### 8.2 Filters

| Filter | Examples |
|--------|----------|
| `tag:` | `tag:work` |
| `category:` | `category:dev` |
| `page:` | `page:2`, `page:current`, `page:all` |
| `status:` | `online`, `offline`, `broken`, `ok`, `checked`, `unchecked`, `pinned`, `unpinned`, `tagged`, `untagged`, `noted`, `unnoted`, `feed` |
| `opened:` | `today`, `week`, `month`, `year`, `never`, or a range: `opened:>90d` |
| `added:` | `today`, `week`, `month`, `year`, or a range: `added:<30d` |
| `host:` or `site:` | `host:github.com` (also finds `gist.github.com`), `site:nas.lan` |
| `-` before any filter | `-tag:archive`, `-status:pinned`, `-host:github.com` |

Filters combine with each other and with plain words: `tag:dev -status:pinned api`. They are offered as you type.

**Ranges.** Instead of a word, `opened:` and `added:` take `<` (newer than) or `>` (older than) and a number of days, weeks, months or years: `d`, `w`, `m` (30 days) or `y` (365 days), and a bare number is days. `added:<30d` is what you added in the last 30 days; `opened:>90d` is what you have not opened in 90 days, and like `:stale` it includes what you never opened at all: add `-opened:never` to leave those out. A bookmark without an added date falls in no `added:` range.

**Addresses.** `host:` and `site:` are the same filter: the bookmark's host contains what you typed, so `host:github.com` also finds `gist.github.com` and `host:github` finds both. A scheme, path or `www.` typed along is ignored.

The MCP search tool and the assistant read the same `host:`, `site:`, `added:` and `opened:` filters in their search words ([§24.6](#246-the-mcp-endpoint)).

**Tags as a mode.** `#` on the dashboard opens the panel on your tags, and inside the panel `#` at the start does the same; `#docker` and `tag:docker` mean the same. Join tags with `AND` and `OR`, written the same in every language: `docker AND linux OR network` finds what carries both docker and linux, or network (AND binds tighter, and a space between two tags counts as AND). While you type a word that is not yet a whole tag, the panel offers the tags that complete it, and once a tag is done it offers AND and OR. A `#` inside a finder's search or a question to the assistant stays text.

<a id="83-beyond-the-current-page"></a>

### 8.3 Beyond the current page

- **`@`** at the start searches every page; each result names its page.
- **`Shift + F`** is the opposite: a bar above the grid that hides non-matching rows on this page and keeps the layout and cursor. Widgets step aside while it filters, and the matching letters are marked in the names that are left. Several words narrow it further: every word must match, in any order. A collapsed category with a hit opens while you filter and folds again afterwards. `↓` or `Enter` puts the cursor on the first row left, so `j`/`k` walk only what you can see; `Enter` on a filter that leaves one bookmark opens it. `Escape` clears it, a second `Escape` closes it.
- **`:find text`** does the same from the command palette.

<a id="searching-the-web"></a>

#### 🌐 Searching the web

With an engine set, the search panel also searches the web. Nothing leaves the server while you type: the last row, **Search the web: …**, waits for **`Shift + Enter`** (or a click). Then the results appear under **From the web**, below your own bookmarks.

<p align="center"><img src="screenshots/manual.md/08-web-search.jpg" alt="The search panel after typing maps and pressing Shift + Enter: the bookmark matches on top, then From the web with the Web, News, Videos and IT categories and three results, the first marked In your bookmarks: Maps" width="840"></p>
<p align="center"><sub><kbd>Shift</kbd> + <kbd>Enter</kbd> asks the engine; its results come under your own bookmarks.</sub></p>

- **The engine**: Behavior → Keyboard & search → **Web search**: **Off** (the default), **SearXNG** with the address of your own instance, or the **Brave Search API** with a key from api.search.brave.com. SearXNG must have `json` under `search.formats` in its `settings.yml`. **Test connection** runs a search for *test* and says how many results came back, or why not.
- **Private by design**: the server asks the engine, so the engine sees your server and never your browser. A result loads nothing until you open it: no favicons, no thumbnails. Web searches are not written to the activity log, and the server keeps no record of them.
- **Categories**: Web, News, Video, and IT with SearXNG. **`Shift + ←`/`→`** steps between them.
- **A site you already keep**: a result from a host you have a bookmark for shows *In your bookmarks: ‹name›*. **`Alt + Enter`** opens your bookmark instead of the result.
- **Reading before opening**: **`→`** on a result shows its title, address, date and text in a column beside the list; **`←`** closes it. Not on a phone.
- **Nothing found**: the panel says why (no results, an engine that did not answer, a rejected key, SearXNG refusing JSON) and offers **Open in ‹engine›** to search on the engine's own page.
- **Recent on the web**: the last eight web searches, in this browser only, as a folded group in the empty panel, with a row to clear them.
- An answer is kept for a minute, so the same search again is instant; the engine has five seconds to answer. At most 20 results per search.

<a id="84-from-the-browsers-address-bar"></a>

### 8.4 From the browser's address bar

nextDash describes itself to your browser as a search engine (`/opensearch.xml`).

- **Firefox**: Settings → Search → Search shortcuts; give it a keyword.
- **Chrome, Edge, Brave**: Settings → Search engine → Manage search engines → Site search; shorten the keyword, for example to `nd`.
- **Safari**: not supported.

Then type the keyword, `Tab`, a term and `Enter`. A search also has an address of its own, `#search?q=your+terms`, which can be bookmarked or opened from a script. Behind a reverse proxy, `X-Forwarded-Proto` and `X-Forwarded-Host` are honoured.

With web search on ([§8.3](#83-beyond-the-current-page)), nextDash offers a second engine, **‹title› Web** (`/opensearch-web.xml`), which opens the dashboard with the web results already asked: `#search?web=your+terms`.

<a id="85-commands"></a>

### 8.5 Commands (`:`)

A lone **`:`** lists every command in five groups (Bookmarks, Search & navigate, Look & layout, Smart collections, Settings & tools), with your recent commands on top. Commands with an argument complete as you type. A toggle keeps the palette open and shows its new state; a setting command such as `:density`, `:columns` or `:theme` lists its choices with the one in force tinted and marked *current*.

Each command in the list has a short sentence beside it that says what it does: `:DOCKER`, *Show your containers*.

A slip in a command is forgiven. Type `:dokcer` and the palette offers `:docker` as *Did you mean*. One swapped, missing, extra or wrong letter counts as a single slip, two for names longer than four letters. Anything that already matches a command by its first letters is answered as before.

<details>
<summary>📷 Screenshot: A typo in a command</summary>

<p align="center"><img src="screenshots/manual.md/08-command-typo.jpg" alt="The search panel in command mode with dokcer typed: one row, :DOCKER, marked Did you mean" width="860"></p>
<p align="center"><sub>A swapped letter still finds the command.</sub></p>

</details>

| Command | What it does |
|---------|--------------|
| `:new` / `:add` | Full form / quick add |
| `:edit` · `:move` · `:copy` · `:note` · `:pin` · `:unpin` · `:remove` | On the selected bookmark |
| `:pin tonight` · `:pin weekend` · `:pin week` | Pin the selected bookmark for a while (**v1.36.0**, [§6](#pin-for-a-while)); `:pin` alone pins for good |
| `:remind <when>` · `:remind <name> <when>` · `:remind clear` | Set or clear a reminder on a bookmark ([§6](#bookmark-reminders)) |
| `:related` · `:related <name>` | The links that belong with a bookmark ([§6](#related-links)) |
| `:service <name>` | The Service overview of a bookmark or a container ([§15.13](#1513-the-service-overview)) |
| `:tag` · `:tag work` · `:tag +name` · `:tag -name` | List tags, browse a tag, add or remove a tag on the selected bookmark |
| `:filter <tag>` | The tag view for a tag |
| `:find <text>` / `:find clear` | Filter this page |
| `:open all` · `:open pinned` · `:open tag <name>` · `:open category <name>` · `:open last [n]` | Open several in tabs (at most 15 at once) |
| `:page <name or n>` · `:page new <name>` | Switch page · create one |
| `:category <name or n>` · `:category new <name>` | Jump to a category · create one |
| `:recent` · `:overview` | Recent bookmarks · pages panel |
| `:news` | The news window of the feeds you watch (`:feeds` does the same). With no feed watched it points to Watch feeds in Config |
| `:unsorted` | The Bookmarks view on Unsorted, like `Shift + U` |
| `:cloud` | The tag cloud, the window `/` opens |
| `:save` · `:saved` · `:history` | Saved searches and search history (saved searches are kept in settings) |
| `:sort order\|az\|opened\|added\|opens\|issues` | Sort the focused category |
| `:stale [days]` · `:duplicates` | Cleanup lists |
| `:goto <url>` · `:goto config\|stats\|docker` | Go somewhere |
| `:goto cat:<name>` · `:goto #<tag>` | Surprise me (**v1.36.0**): open a random bookmark from a category on this page, or with a tag on any page. Bookmarks that are down are skipped ([§9.2](#92-categories)) |
| `:heat` | Usage heat on or off, like `Shift + D` ([§6](#usage-heat)) |
| `:postcard` | Share the page on screen as an image ([§9.9](#99-sharing-a-page-as-an-image)) |
| `:inbox` · `:inbox triage` | The inbox |
| `:health [broken\|duplicate\|stale\|unused\|unchecked\|missing-preview\|shortcut-conflict\|healthy\|all\|refresh]` | Opens the Bookmarks view on that filter, and re-scans on `refresh` |
| `:health page <name>` | The Bookmarks view on one page |
| `:docker` | The Containers view |
| `:docker <name> open` · `:docker <name> logs` · `:docker <name> start\|stop\|restart\|pause\|update\|remove` | One container: `open` goes to its web UI, or to the view when it has none; the actions need `NEXTDASH_DOCKER_CONTROL=1` |
| `:monitor` · `:monitor off` | How many bookmarks are checked · switch checking off everywhere (asks first) |
| `:config [section]` | A config section, for example `:config appearance` |
| `:backup` · `:export` · `:trash` | Backups · download a backup · the trash |
| `:share` · `:import` | Share the page on screen as a template file ([§9.8](#98-page-templates)) · restore from a backup (`.zip`) or import a page from a template file |
| `:archive <bookmark>` | Keep a local copy of that bookmark's page, or of the bookmark the cursor is on when you type no name ([§12.6](#126-keeping-a-copy-of-a-page)) |
| `:ask [question]` · `:tour [name]` | Open the assistant, and ask a question straight away when one follows ([§24.11](#2411-the-assistant)) · list the guided tours and replay one |
| `:favicons fetch` · `:favicons on\|off` | Download every icon again · show icons |
| `:metadata` | Bookmarks without a preview |
| `:theme <name>` · `:dark` | Theme · flip light and dark |
| `:studio` | The theme studio, like `Shift + A` (`:themes` does the same) |
| `:depth` · `:surface` · `:effects` · `:widgetbg` · `:widgetopacity` · `:glow` · `:contrast` · `:backdrop` · `:pattern` · `:harmonize` | Surfaces ([§17](#17-appearance)) |
| `:layout <preset>` · `:density` · `:columns <1-8>` · `:spacing` · `:columngap` · `:margins` · `:width on\|off\|all` · `:rows` · `:packed` · `:fontsize` | Grid |
| `:switcher` · `:buttonstyle` · `:maxtabs` · `:maxactions` · `:buttons` · `:header` | Header and action buttons |
| `:action` / `:actionbar` · `:action on\|off` · `:action keys [on\|off]` · `:action hide [seconds]` | Where the action bar stands (`right`, `left`, `bottom`, `header` or `menu`, one menu behind a button), switch it on or off, show the key on each button, and how long a docked bar waits before it slides away (0, 2, 5, 10 or 30 seconds) |
| `:clock` · `:time` · `:unit` | Where the header clock stands (on its own line, beside the view name, or in a column of its own) · 24-hour or 12-hour time · weather in °C or °F |
| `:weather` · `:weather <town>` | Which town the weather is read from, with *Clear the town*; a town after it sets that town and switches the weather line on |
| `:highlight subtle\|strong` · `:items [n]` | How strongly the row under the cursor is lit · how many bookmarks a category shows before *+N more* (0 shows every bookmark; 5, 8, 10, 15 or 20, or any number up to 200) |
| `:collapse on\|off` · `:empty on\|off` · `:tags on\|off` | Start every category folded or open · hide categories with nothing in them · show tags on the rows |
| `:preview` · `:title` · `:opacity` · `:animations` · `:status` · `:shortcuts` · `:lang` | Display toggles |
| `:locklayout` | Lock or unlock drag and drop |
| `:legend` · `:hypr` | The key legend under the grid on or off · Hypr mode on or off ([§6](#hypr-mode)) |
| `:collections` | Smart collections on or off |
| `:telemetry on\|off` | Analytics (reloads the page) |
| `:cheat` · `:help` · `:whatsnew` · `:digest` · `:reload` | Cheat sheet · release notes · latest weekly digest · reload |
| `:checkup` | One guided round through what is worth tidying up ([§12](#the-checkup)) |
| `:edit mode` | Switches edit mode on or off ([§4](#edit-mode)) |

<details>
<summary>📷 Screenshot: the command palette (<kbd>:</kbd>)</summary>

<p align="center"><img src="screenshots/manual.md/08-commands.jpg" alt="The command palette opened with a lone colon, listing five command groups with their counts" width="860"></p>

</details>

The palette is drawn like the dashboard: its fill follows how solid the categories are in your theme, it starts with the same skewed blocks as a column head, and its mode word is set as a column head is. Themes with their own fill (neon, terminal, ink, paper) keep it.

<a id="86-finders"></a>

### 8.6 Finders (`!`)

`! shortcut query` sends the query to another site: `! g nextdash` searches Google. A fresh install has DuckDuckGo on `du` and Brave Search on `b` (an install that already existed was given Brave Search once; delete it and it stays deleted). `! w` without a query opens the site's own search page.

<p align="center"><img src="screenshots/manual.md/08-finders.jpg" alt="The search panel on its finders tab: a question mark typed, and the two finders Brave Search and DuckDuckGo with their shortcuts" width="840"></p>
<p align="center"><sub><kbd>?</kbd> lists the finders with their shortcuts.</sub></p>

**Config → Finders** manages them: a name, a shortcut and a URL with `%s` where the query goes (for example `https://github.com/search?q=%s`). Names and shortcuts must be unique. Rows can be dragged or moved with `↑`/`↓`, carry tags, and show how often each finder was used; the ones you use most are suggested first. **Include finders in search** (Behavior → Keyboard & search) shows them among ordinary results.

With that setting on (it is by default), a search that matches nothing lists your three most-used finders under the *no matches* line (**Search on …**), with what you typed already filled in. Click one, or reach it with `↓`, to ask that site instead.

<sub>[↑ Contents](#table-of-contents)</sub>

---

<a id="9-pages-categories-and-collections"></a>

## 9. 🗂️ Pages, categories and collections

> [!NOTE]
> **In short:** organise with pages, categories and collections: sort, fold and spread categories over columns, move bookmarks, and let smart, custom and tag collections gather links for you.

<a id="91-pages"></a>

### 9.1 Pages

- **Create**: **New page** in the pages panel (`Shift + P`, then `n`), `:page new`, **Structure → Pages**, or **New page…** in the bookmark form.
- **Add a bookmark**: right-click the header → **Add new bookmark** opens the add-bookmark form ([§5.2](#52-the-full-form-ctrl-shift-a)) with this category already chosen. It is not offered on a smart collection or the list of unfiled bookmarks.
- **Rename, emoji, colour**: double-click the page tab, or use Structure → Pages.
- **Reorder**: drag a row in Structure → Pages, or `↑`/`↓` on a focused row.
- **Delete**: the × in the pages panel (asks twice) or Structure → Pages. The page goes to the trash with its categories and bookmarks.
- **Duplicate**: on the page row in Structure → Pages; asks whether the bookmarks come too.
- **Share or import**: **Share this page…** and **Import a page…** in the page switcher, **Save as template…** on the page row in Structure → Pages, or the palette ([§9.8](#98-page-templates)).
- **Go back to an earlier state**: **History…** in the page switcher lists the earlier links and layouts of the page and restores one ([§18.3](#page-history)).

Page names are unique. Each row in Structure → Pages shows how many bookmarks the page holds.

<details>
<summary>📷 Screenshot: another page, full page</summary>

<p align="center"><img src="screenshots/manual.md/09-second-page.jpg" alt="The Reading page chosen in the page switcher: its own Articles and Tutorials categories beside Today, Fresh and an Unsorted widget" width="860"></p>

</details>

<a id="92-categories"></a>

### 9.2 Categories

<img src="screenshots/manual.md/09-category-menu.jpg" alt="The right-click menu on a category header: Add new bookmark, Rename, Show as tiles, Spread across columns, Insert icon, Move to page, Add category and Delete, with their keys" width="281" align="right">

- **Create**: the **+** in a category header or the button under the last category (on the page you are on), `:category new`, **New category…** in the bookmark form, or **Structure → Categories**.
- **Rename**: `F2`, a long press or double-click on the header, the right-click menu, or Structure → Categories.
- **Icon**: an icon is part of the title. Type an emoji in the name, or right-click the header → **Insert icon…** to put an app icon in it (written `:file.svg:` in the name). Widgets are titled the same way.
- **Tiles**: right-click the header → **Show as tiles** draws the category's bookmarks as a grid: a large icon, the name under it, the status as a dot on the corner. **Show as rows** goes back. The choice belongs to that category; Terminal and Launcher keep their own designs.
- **Move**: drag the `//` in the title. The page holds still and a dashed box shows where the category lands; drop it on the line between two columns to make it wide. On the header, `Alt + ←/→` moves it one place and `Shift + Alt + ←/→` to the previous or next page. Without a mouse: `↑` on the block's top row (or `Shift + Home`) steps onto the title, `Tab` goes to the `//`, and `Space` picks the block up. The arrows move the box, `W` switches one column and wide, `Enter` drops, `Esc` cancels. **Move to page** in the right-click menu sends it to any page, where it lands last. Widgets and collections move the same way, except a tag collection, which shows wherever its tag is. Undo is on the notice, or `Ctrl/Cmd + Z` while it shows.
- **Overview**: Structure → Categories is one table for every page, grouped by page; a page's row folds its categories away. Chips narrow it to some pages or to a view (*Spread*, *With broken links*, *Empty*), and columns show each category's bookmarks, broken links and whether it spreads. The order of categories is set on the dashboard, not here.
- **Delete**: `Delete` on the header, the right-click menu, or Structure → Categories. The bookmarks are kept and lose their category; the category goes to the trash.
- **Surprise me**: the dice in a category header (**v1.36.0**) opens a random bookmark from that category, skipping the ones that are down. `:goto cat:<name>` does the same for a category on this page, and `:goto #<tag>` for a tag on any page.
- **Duplicate**: on the row in Structure → Categories, with its width, icon and sort, and optionally its bookmarks.
- **Labels**: a long category can be split without making a new one. A label is a small name with a hairline to the right edge, between two bookmarks. Right-click the header and choose **Add label** (it lands at the end), or right-click a bookmark and choose **Add label above**. Type the name where it appears: click it or press `F2`, `Enter` keeps it, `Esc` cancels, and an empty new label goes away again. Move a label with `Alt + ↑/↓` or its menu, and delete it from its menu; **Undo** brings it back. A bookmark dragged across a label joins that group. A sorted category hides its labels and keeps them, and the tiles view shows each one across the whole row. A label is not a bookmark, so no count, search, check or export sees it. A category holds at most 50, and page templates keep their names and positions.

<p align="center"><img src="screenshots/manual.md/09-category-tiles.jpg" alt="A category shown as tiles: a grid of large icons with the bookmark names under them" width="290"></p>
<p align="center"><sub>Show as tiles: the same bookmarks as a grid.</sub></p>

<p align="center"><img src="screenshots/manual.md/09-label-rows.jpg" alt="The Docs category with two labels between its bookmarks, Tools and Reference, each a small name with a line to the right edge" width="290"></p>
<p align="center"><sub>Labels split a long category into groups.</sub></p>

<p align="center"><img src="screenshots/manual.md/09-move-block.svg" alt="Three short loops: a category lifted from the left column and set down in the middle one with a dashed box where it lands, a category dropped on the line between two columns so it spans both, and a category sent to page 2" width="630"></p>

A category you just created stays visible even with *hide empty categories* on, until you leave the page.

<a id="93-sorting-and-folding"></a>

### 9.3 Sorting and folding

Each category header has a **⋯** menu with **Manual**, **A–Z**, **Last opened**, **Newest**, **Most opened** and **Issues first**. The chosen sort shows as a short chip in front of the ⋯ (*A–Z*, *Rec*, *New*, *Top*, *Issues*); click it to go back to manual order. **Last opened** and **Most opened** put bookmarks never opened last. Pinned bookmarks always stay on top. A sorted category cannot be dragged, and the cursor and a short note say so. Sorting is only a view; the stored order changes when you drag.

**Issues first** (**v1.36.0**) puts the bookmarks that are down on top, then the ones with a failing check or a certificate about to expire, then the rest in their own order. It needs link checking to be on, and it sorts again when a check comes back, without a reload.

<p align="center"><img src="screenshots/manual.md/09-issues-first.jpg" alt="A category header with its sort menu open: Manual, A to Z, Last opened, Newest, Most opened and Issues first, the last one marked as needing link checking" width="520"></p>
<p align="center"><sub>Issues first in a category's sort menu.</sub></p>

Click a header, or press `Enter` on it, to fold the category. **`.`** folds or unfolds everything on the page, widgets included; the state is kept per page. **Start with categories collapsed** (Appearance → Layout) starts every category folded.

<a id="94-moving-and-reordering-bookmarks"></a>

### 9.4 Moving and reordering bookmarks

- Drag a row within its category or onto another. A click still opens; a long press still edits.
- `Alt + ↑/↓` moves the selected bookmark within its category; `Shift + Alt + ←/→` moves it to the next category.
- `m` moves it to any category or page.
- Moves can be undone from the toast for eight seconds.
- **Lock layout** (Behavior → General, or `:locklayout`) turns dragging and moving off for bookmarks, categories and widgets.

<a id="95-spreading-a-category-across-columns"></a>

### 9.5 Spreading a category across columns

A category can run across several columns, so a long list of short entries flows across instead of down.

| Route | How |
|-------|-----|
| Mouse | Right-click the header → **Spread across columns** |
| Keyboard | **`Shift + W`** on the header |
| Command | `:width on` / `:width off`, or `:width all` to switch every category back |
| Config | The ↔ button on the row in Structure → Categories |

The number of columns is not a setting: it follows from **items per category** and the number of bookmarks. With a limit of fifteen:

| Bookmarks | Columns |
|---|---|
| 1–15 | 1 |
| 16–30 | 2 |
| 31–45 | 3 |

The column count of the grid is the ceiling. Spreading needs a limit on items per category and at least two columns. With **Pack columns tightly** on, the categories after a spread one fill in beside and below it. On a phone held upright every category is one column wide. **Appearance → Layout → Categories across columns** holds the limit, whether new categories start spread (they do by default), and whether *turn spreading off everywhere* covers this page or all pages. A walkthrough is under Config → Help → Structure & bookmarks.

<a id="96-smart-collections"></a>

### 9.6 Smart collections

**Structure → Collections** turns them on. Each has its own item limit (0 = unlimited) and can be limited to certain pages.

| Collection | Shows |
|------------|-------|
| **Today** | What you tend to open at this time, tuned by keywords for office hours, evenings and weekends. Only links you have opened or pinned; until there are any, the collection does not show |
| **Recently opened** | What you opened last |
| **Recently added** | What you saved last (off by default) |
| **Most used** | Ranked by opens; appears once you have opened bookmarks from the dashboard |
| **Stale** | Not opened within the stale threshold |

Editing or deleting a bookmark inside a collection changes the real bookmark.

<p align="center"><img src="screenshots/manual.md/09-smart-collections.jpg" alt="The Today smart collection on the grid: the eight bookmarks you tend to open at this time" width="392"></p>
<p align="center"><sub>The Today collection on the grid.</sub></p>

<a id="97-custom-and-tag-collections"></a>

### 9.7 Custom and tag collections

**Custom collections** (Structure → Collections) take a name, an icon and rules, combined with AND or OR. A rule picks a field:

| Field | Matches |
|---|---|
| **Tag**, **Category**, **Shortcut** | A bookmark that has (*includes*) or lacks (*excludes*) the value you give. The value fields suggest what is already in use |
| **Pinned** | Pinned bookmarks. No value to fill in |
| **Has no tags** | Bookmarks without a tag. No value to fill in |
| **Not opened in (days)** | Bookmarks not opened for that many days, or never |
| **Changed within (days)** | Bookmarks you edited in the last that many days |

For example, *Has no tags* AND *Not opened in 90 days* gathers what you saved and forgot.

**Tag collections** turn each tag used by enough bookmarks into its own group; raise the minimum to keep one-off tags out.

<a id="98-page-templates"></a>

### 9.8 Page templates

A page can be saved as a template file and imported on another install, or kept as a starting point. The file holds the layout, the categories, the widgets and the links; it never holds when a link was opened, how it checked, stored sign-ins or other settings.

- **Share.** **Share this page…** in the page switcher (or **Save as template…** in Structure → Pages, or `Share “name” as a template file` in the palette) lists the addresses on your own network (`192.168.1.10`, `nas.lan`) and turns each into a name you can change, such as `jellyfin`. The importer fills in their own address for each service once. Public addresses go as they are, and **Include the text of notes** is off until you tick it. **Download** saves the file, or copy it to paste into a post. Icons travel inside the file.
- **Import.** **Import a page…** (or `Import a page from a template file` in the palette) takes a file or pasted text and shows what is in it (categories, widgets, links) and asks for one address per service. A link whose service is left empty is skipped, as are links with an address that is not allowed and widgets this version does not know; the result says how many. Importing always makes a **new page**; nothing on your other pages changes.
- **Start from a template.** An empty page offers **Start from a template…**: the template fills that page instead of making another.
- **The three that come with nextDash.** The import dialog also offers **Homelab**, **Media server** and **Developer** under *Or start from:*, and the Quick start guide offers them too ([§2](#first-launch)). For these, **Where do these run?** takes one server address and fills in every service's address with its usual port; an address you change by hand stops following it. In the guide the page goes where your answer about the example links says: a new page beside them when you kept them, the emptied first page when you started empty.

A file is at most 2 MB and holds at most 500 bookmarks, 100 categories and 50 widgets. A page that is larger says so when you share it.

<sub>[↑ Contents](#table-of-contents)</sub>

---

<a id="99-sharing-a-page-as-an-image"></a>

### 9.9 Sharing a page as an image

To show a dashboard to someone without handing over the addresses behind it, make a picture of it. **Share as image…** (**v1.36.0**) in the page menu (the page switcher, or *All pages*) or `:postcard` shows the grid you are looking at as a picture in a window, with two buttons: **Copy image** puts it on the clipboard, **Save PNG** downloads it.

Switches under the picture hide what you would rather not share, and the picture is made again at once:

- **Addresses and hosts**: the web addresses and host names in names and rows.
- **IP addresses**
- **Notes**
- **Widget text**: the text inside widgets.
- **Show nextDash mark**: a small nextDash mark in the corner.

The hiding is done in the picture only; your dashboard is not changed. The picture is flat: a background image and the blur behind glass panels are not drawn. A browser that cannot copy a picture says so and offers **Save PNG**.

<p align="center"><img src="screenshots/manual.md/09-share-as-image.jpg" alt="The Share as image window: a preview of the page, the switches Addresses and hosts, IP addresses, Notes, Widget text and Show nextDash mark, and the buttons Copy image and Save PNG" width="620"></p>
<p align="center"><sub>Share as image: the preview, the switches and the two buttons.</sub></p>

<sub>[↑ Contents](#table-of-contents)</sub>

---

<a id="10-tags"></a>

## 10. 🏷️ Tags

> [!NOTE]
> **In short:** tags are free labels, stored in lower case. Add them in the form or with `t`, filter by them, manage them in one place and accept suggestions. Notes are covered here too.

<a id="101-tags-on-a-bookmark"></a>

### 10.1 Tags on a bookmark

- Set them in the bookmark form, the side panel in the Bookmarks view, with `t`, or with `:tag +name`. The form, the side panel, `t` and the selection's tag picker each show the tags this bookmark is likely to want, under **Suggested**; `Shift + T` opens at the top of its list, with those first.
- Stored in lower case, trimmed, without duplicates. Autocomplete offers the tags you already use.
- **Tags on rows** (Appearance → Rows → Bookmark display) shows them as chips on the dashboard: the first few, then a count. The chips are labels only; to see everything with a tag, use the tag cloud (`/`) or select the bookmark and press `t`.

<a id="102-filtering-by-tag"></a>

### 10.2 Filtering by tag

**The tag cloud.** `/` opens it, centred in the window. It shows every tag in your library, from every page, in three sizes: the most used are largest. Each tag has its count beside it, and within a size tags stand in A–Z order.

- Click a tag, or press `Enter` on it, to open that tag's **tag view**.
- `Shift`+click or `Shift + Enter` stacks tags instead of opening: the view then shows bookmarks with **any** of them. Each other tag shows **+N**: how many bookmarks it would add. A tag that would add nothing is dimmed.
- Type a few letters to find a tag. Tags that do not match are dimmed, and the first match is selected. `Backspace` removes a letter, and `Escape` clears what you typed before it closes the cloud.
- The cloud is for desktop windows. On a phone, open a tag view with a `#tag/` link or `:filter <tag>`.
- **An example, while you have no tags.** With no tag on any bookmark there is no cloud to show. The Quick start step *Browse by tag* then opens an example once, so you can see the shape of it: ten made-up words, a line saying so and an **Open the Tags view** button. Its words are nobody's tags and cannot be picked. Afterwards the step opens the Tags view itself, and the real cloud takes over as soon as a bookmark carries a tag.

<p align="center"><img src="screenshots/manual.md/08-tag-cloud-example.jpg" alt="The example tag cloud: ten words such as docs, homelab, dev and media with their counts, the note These are example tags, and the button Open the Tags view" width="512"></p>

**The tag view.** It lists the bookmarks that carry the tag, from all pages, in one table. A tag you stacked shows as pills, each with a **×** to take it out, and **+ tag** adds another, with suggestions. With two or more tags the word between the pills is a switch: **or** shows the bookmarks with any of them, **and** only those with every one. An **and** view that finds nothing offers **Show any of them**.

- The **header** shows where you came from, the tag (or tags), and a line of figures: how many bookmarks, on how many pages, what was opened last and most, and how many are broken. **Open all** opens every bookmark shown, **Copy links** copies their addresses, and **Manage tag** can **Rename** the tag, **Merge into another tag**, or **Remove from all bookmarks**. Each of these can be undone.
- The **rail** on the side lists **Related tags** (click one to switch to it, `Shift`+click to add it), the **Pages** the bookmarks live on, and a **Health** filter for broken or never opened bookmarks.
- The **toolbar** has a search box (`/` jumps to it), a count such as "12 of 40", and a sort menu. The search reads names, addresses, sites and tags; with several words, every word must match somewhere, in any order. Clicking a column head sorts by it too. The table shows each bookmark's name and site, its other tags, its page, how often and when it was last opened, and its score. **Score** sorts by health score, highest first, with bookmarks not checked yet last; **Page** follows the order of your page tabs. The view remembers the sort you picked last, on this device.
- Move with `↑` `↓`, `g` and `End` jump to the first and last row, `Enter` opens the bookmark, `i` opens its side panel (details, tags, health, with **Open** and **Edit**), and `e` opens the bookmark form. `a` adds the suggested tags of the focused row ([§10.4](#104-tag-suggestions)). Each row carries the site's icon.
- On a row, `Shift` plus `E`, `P`, `T`, `M`, `D`, `C`, `R`, `L` or `J` does what it does on the dashboard: edit, pin, tags, move, delete, check mode, health, share link and QR code. `Delete` deletes, `Ctrl/Cmd + C` copies the address, and the row menu is the dashboard's. The cheat sheet has a **Tag view** section with all of it ([§7.6](#76-the-cheat-sheet)).
- `x` ticks a row. `Alt`+click ticks one, `Shift`+click ticks a range, and the tick in the header ticks everything shown. A bar then offers **Open**, **Add tag…**, **Move to…**, **Delete** and **Clear**. **Add tag…** puts one or more tags (separate them with commas; the tags in use are suggested) on every ticked bookmark, and can be undone. **Move to…** takes a page; categories belong to one page, so they are offered only when every bookmark is on the same one.
- `Escape` lets go of one thing at a time: the side panel, then the selection. After that it leaves the view and takes you back to the page you opened it from. In the search box, `Escape` first clears what you typed. The home icon and your browser's Back button do the same.
- Ways in: the tag cloud, `f` on a selected bookmark (it filters by that bookmark's tag), `:filter <tag>`, or `Shift + T` (below).
- The view's address is `#tag/<tag>` (several tags are joined with `+`, and `?all` marks an **and** view, as in `#tag/linux+security?all`). Bookmark it or share it, and it opens on the same tags.

**The tag view of every bookmark.** `Shift + T` opens the tag view with no tag picked: every bookmark from every page in one table. The header says how many have no tags, and the rail starts with a **Without tags** filter that keeps the list to those, followed by the tags in use. Click a tag there to open its own tag view; Back returns here. The address is `#tags`.

In the tag view the row letters are the dashboard's: `j`/`k` move, `x` ticks, `i` opens the side panel, `e` edits, `t` tags, `m` moves, `p` pins, `c` sets checking, `s`/`q` share or show a QR code, `r` shows it in the Bookmarks view, `w` watches its feed, `d` deletes, `a` adds the suggested tags, `Ctrl/Cmd + Enter` opens it in a new tab and `Ctrl/Cmd + C` copies its address. A small legend under the list shows them; `Shift + H` hides or shows it, and the strip beside the page name says what the keys do.
- Tag chips on dashboard rows are labels only; they are not clickable.
- `tag:work` in search narrows results without opening the view.

<p align="center"><img src="screenshots/manual.md/08-tag-cloud.jpg" alt="The tag cloud: every tag in three sizes, each with its count, and the keys along the bottom" width="512"></p>
<p align="center"><sub>The tag cloud (<kbd>/</kbd>): the most used tags are largest, and each shows its count.</sub></p>

<p align="center"><img src="screenshots/manual.md/08-tag-view.jpg" alt="The tag view: a header with the tag and its figures, related tags and pages in a rail, and a table of bookmarks" width="720"></p>
<p align="center"><sub>The tag view: every bookmark with the tag, from all pages, with related tags and pages in the rail.</sub></p>

<a id="103-managing-tags"></a>

### 10.3 Managing tags

**Config → Bookmarks → Tags** lists every tag with how many bookmarks carry it. Rename or delete a tag everywhere at once; renaming onto an existing tag is refused. Expand a tag to see its bookmarks and remove it from one. `↑`/`↓` move and `/` focuses the filter.

Each tag row has a colour menu: **No colour**, Red, Orange, Yellow, Green, Teal, Blue, Purple or Pink. A coloured tag is tinted in the tag cloud, in the tag chips on bookmark rows and in the preview card. The tint follows the theme, pale on a light one and deep on a dark one. The colour follows the tag when you rename it and goes with it when you delete it.

<a id="104-tag-suggestions"></a>

### 10.4 Tag suggestions

nextDash proposes tags for bookmarks that lack them. It never tags anything without asking: every suggestion waits for a click, unless you switch on **Add what it finds straight away**.

**Where suggestions come from.** For each bookmark the app weighs these sources, strongest first. A bookmark is offered at most two tags, and a stronger source wins over a weaker one.

1. **Your rules**: written on the **Your rules** tab of Config → Bookmarks → Tag suggestions: `github.com → #code`, a site or a site plus one section (`youtube.com/@veritasium`). A rule needs no evidence and beats everything else.
2. **Your own tags**: when at least three bookmarks on a site are tagged and most of them (60%) share a tag, the rest of that site is offered it.
3. **Self-hosted apps, by name**: an app on your own network sits at an address no list can know (`192.168.1.20:8989`, `sonarr.home.lan`, a Tailscale name), so it is recognised by what it is called: the first part of the host name, a word in the bookmark's name or page title, or its default port. Some 1,900 apps are known, from Sonarr to phpMyAdmin; each gives `#self-hosted` plus what it does (`#media-server`, `#networking` …). The long tail is only trusted on a private address, so a public page called *Ghost* is not taken for the blog engine. A domain where two or more of your apps live (`jellyfin.example.cc`, `radarr.example.cc`) counts as home too.
4. **Anything else at home**: a bookmark on a private address that matches no app still gets one row offering `#self-hosted`, labelled *On your home network*.
5. **The catalogue**: a list shipped with the app of 645 subjects and some 81,000 sites that belong to them, from `#news` and `#banking` to `#3d-printing` and `#adult`. Subjects have broader parents (`#kotlin` under `#dev`), and a subdomain is known by its parent domain. A section of a site can have its own subject: a science channel on YouTube is `#science`, YouTube itself `#video`.
6. **Wikidata** (on by default): for a public site the catalogue does not know, the server asks Wikidata once what it is. Only the host name leaves the server; an address on your network never goes out. Answers are kept for 90 days, and for 30 when Wikidata does not know the site.
7. **The page itself** (only after **Read their pages**): the page's own keywords. At least two of them have to point at the same subject before it is offered.

**In your words.** The catalogue's subject is renamed to the tag you already use for it. If every GitHub link here is tagged `#code`, a new one is offered `#code`, not `#dev`, so a tidy collection is not split in two.

**Where you see them.**

- **In the rows** of the Bookmarks view, the inbox and the tag view: a dashed chip after a row's tags. Click it to add the tag, **×** to turn it down. A suggestion comes first in the row; when there is no room, the row's own tags fold into **+n**, and further suggestions into **+N**. **+N** opens a list of every suggestion for that row, each to add or turn down; **+n** lists the tags the row already carries. A line over the list counts them, *7 tag suggestions in this list · Add all*.
- **One bookmark at a time**: in the bookmark form, the Bookmarks view's side panel, `t` and the selection's tag picker, under **Suggested** ([§10.1](#101-tags-on-a-bookmark)). In the form and the tag popover, **Read page** reads that one page when nothing else turns up.
- **Grouped**: Config → Bookmarks → Tag suggestions proposes one tag for a whole group, meaning every bookmark on a site, or every bookmark an app or rule covers. Each row names its source and its count; click the row or its count to open the group and leave single bookmarks out. **Apply** tags the rest (undo in the toast). At most 25 rows show at a time.
- **A row in the notifications bell** offers a look when ten suggestions are waiting; switch it off with **Offer to review tag suggestions** under Behavior → Notifications & tips → Offers.

Opening a view never goes online by itself: the rows show what the catalogue, your rules, your own tags and pages already read can say.

**Finding more.** **Find tags** asks further, the catalogue first and then Wikidata:

- In Config → Bookmarks → Tag suggestions its menu offers *Bookmarks without tags*, *All bookmarks*, *Unsorted* and *Inbox*, each with its count, and *Read their pages* for the bookmarks nothing else can place. Reading pages fetches each one, so it says how many first, shows progress and can be stopped; only a dozen keywords per page are kept.
- In the tag view (`#tags` or `#tag/<tag>`) its menu offers *Bookmarks without tags* and *Bookmarks shown* for the rows on screen, and *Read pages* for them.
- The inbox's **⋯** menu runs it for the inbox's links, and its **With a tag suggestion** filter keeps the list to the ones it found something for.
- The row menu and the selection bar do it for one bookmark or the ones you ticked.
- **For one category**, from the right-click menu of its title on the dashboard (**Find tags for this category**), or from the right-click menu of a bookmark in Config → Bookmarks. It looks only at the bookmarks in that category on that page, and says so when the category is empty.

What it finds lands in the rows as suggestions, and a toast offers **Show**. With **Add what it finds straight away** ticked, the tags go on at once instead. That choice is a setting: it is kept on the server with your other settings, or in the browser if you keep settings per device, and it is off until you switch it on.

**Quietly, for new links.** A link that arrives in the inbox or your bookmarks after this browser first looked is looked up on its own: nothing is shown, no tag is written, and what turns up waits as a chip like any other suggestion.

**Turning suggestions down.** **×** on a chip, or **No thanks** on a group, stops that tag from being offered for that site again, wherever you turned it down. A tag you take off a bookmark by hand is not offered back to it either. **N turned down** above the rows, and the list at the foot of the Tag suggestions tab, show what you refused, with a search box and a way to offer any of it again.

**Privacy and switches.** **Look up unknown sites on Wikidata** in the Tag suggestions tab's **⋯** menu switches off every online lookup, the quiet one included. **Forget the scanned keywords** (in the same menu, or under Data & backups → Icons & previews) clears what *Read their pages* kept.

<p align="center"><img src="screenshots/manual.md/10-tag-view-offers.jpg" alt="The tag view for tools: a line reading 4 tag suggestions and Add all under the figures, and dashed suggestion chips after the tags of three rows" width="720"></p>
<p align="center"><sub>Suggestions in the rows of the tag view, with <b>Add all</b> and <b>Find tags</b>.</sub></p>

<p align="center"><img src="screenshots/manual.md/10-tag-suggestions.jpg" alt="The tags field of the bookmark form with one suggested tag, #dev, under it, and a cross to turn it down" width="586"></p>
<p align="center"><sub>In the bookmark form a suggestion waits under the tags field: click it to add it, × to turn it down.</sub></p>

<a id="105-notes"></a>

### 10.5 Notes

Notes are plain text. Edit them in the form, the side panel or with `:note`. Search matches them, and the preview card shows them.

<sub>[↑ Contents](#table-of-contents)</sub>

---

<a id="11-the-bookmarks-view"></a>

## 11. 📚 The Bookmarks view

> [!NOTE]
> **In short:** the Bookmarks view is the library of every bookmark on every page: a rail of filters, a list and a side panel. It is also where health, uptime and drift are watched.

The **Bookmarks view** is the library: every bookmark on every page, with a rail of filters, a list and a side panel. It replaced Config → Bookmarks → List, and it is where availability checking, uptime and drift are watched.

<p align="center">
  <img src="screenshots/manual.md/11-bookmarks-view.jpg" alt="The Bookmarks view: the rail of filters on the left, the list in the middle and the side panel of the focused bookmark on the right" width="860">
</p>
<p align="center"><sub>The Bookmarks view: filters on the left, the list in the middle, the focused bookmark in the side panel.</sub></p>

Open it with **`Shift + B`** or the Bookmarks icon (the whole list), **`Shift + U`** (on Unsorted), `:health` (on the broken ones), or `/#bookmarks`. Old `/#health` and `/#health/monitors` addresses, and `:health`, still land here, on the matching filter; a search that came with them (`hv_q`) comes along, and `hv_refresh` still re-scans on arrival. See [§11.13](#1113-addresses) for the current address scheme.

<a id="111-the-rail"></a>

### 11.1 The rail

A summary at the top shows the score, the trend, the broken count and uptime over 24 hours (the same readouts the old health view carried), plus how many bookmarks nothing checks at all. Below it, filter groups (each block can be switched off under Config → Bookmarks → View → Rail):

| Group | Shows |
|---|---|
| **Views** | **All**, and questions about the filed library: never opened, not checked, opened once, untagged, not on HTTPS, no icon, duplicates, changed recently, plus **Unsorted** (✻), always shown, which swaps the pool for links kept from the inbox with no page yet |
| **Garden** | The plants of the bookmarks you monitor, by stage: **In bloom** (90 days without an outage), **Fully grown** (30), **Young** (7), **Seedling**, and **Drooping** for what is down now. Stays away until something is monitored ([§16.7](#167-the-garden)) |
| **Health** | Broken, Content, Duplicates, Stale, Unused, Unchecked, Monitored, Certificates, Healthy |
| **Check type** | **Has checks**, one entry for each kind of network check this install can run (TCP, Ping, DNS, TLS, HTTP detail, JSON) and **Check down**, each with a count ([§11.14](#1114-the-tests-tab-network-checks)). It sits between Health and Pages, and stays away until a check exists |
| **Pages** | Every page, with a **Manage** link to the pages & categories modal |
| **Categories** | Every category, narrowed to the selected page once one is picked |
| **Tags** | Every tag in use, with an **all** link once there are more than a dozen |

**Also works with https (N)** appears under Health when http:// bookmarks qualify: their own check already ends on https on the same site, because the server redirects there. Nothing extra is asked of the site to find them, so a LAN service that answers plain http never shows up, and neither does an address with its own port. **Convert** on a row, or **All** in the group's head, saves the address as https: the row keeps its checks, tags, opens and health settings, and its uptime history is carried to the new address. The toast offers **Undo**, and the page history ([§18.3](#page-history)) has the state before as well.

Active filters show as removable tokens above the groups, with **Clear filters** to drop them all at once.

<p align="center"><img src="screenshots/manual.md/11-rail.jpg" alt="The top of the Bookmarks view rail: the summary with score, trend, uptime and how many are not checked, then the Views and Health groups with their counts" width="196"></p>
<p align="center"><sub>The top of the rail: the summary, then the Views and Health filters with their counts.</sub></p>

<a id="112-the-toolbar-and-the-list"></a>

### 11.2 The toolbar and the list

The toolbar sits above the list: a **search** field (`/`) that matches name, URL, category, note, shortcut and tags; a count of what is shown; **Group** (No groups, Page, Category, Site, Status, Tag); **Sort** (Page order, Name A–Z, URL, Category, Recently added, Last opened, Most opened, Pinned first, Tags, Shortcut, Usage, Health score, Plant growth); and **Add bookmark**, which opens the full form on the page the list is filtered to.

A bookmark on **Monitor** has a small **plant** at the end of its name, the same one as in the Garden widget ([§16.7](#167-the-garden)). Point at it for the days without an outage; click it for the Health tab, which shows it large with the way to the next stage. It also stands in the head of the side panel. **Plant, beside the name** under Config → Bookmarks → View → Columns takes it out of the list.

<p align="center"><img src="screenshots/manual.md/11-toolbar.jpg" alt="The Bookmarks view toolbar: the search field with its / key, the count of 29 bookmarks, a button to check the unchecked ones, Group, Sort, the density toggle and Add Bookmark" width="860"></p>
<p align="center"><sub>The toolbar above the list.</sub></p>

Rows show icon, name, host, tags, open count and last opened, plus a score column and status glow once Health has joined in. A bookmark with scheduled network checks shows them as small **chips** in the Tags column, problems first, then the other checks, then the tags; what does not fit becomes **`+n`**, which opens a popover listing everything that is hidden (a click on a check there opens the bookmark's Tests tab; `Esc` closes it). A click on a chip opens the Tests tab too, and neither click selects the row ([§11.14](#1114-the-tests-tab-network-checks)). Only the rows near the screen are drawn, so thousands of bookmarks stay fast.

A bookmark that is a container's web UI carries a small **cube** after its title, in the container's state: green running, amber paused or restarting, grey stopped. A click opens that container in the Containers view ([§15.2](#152-the-list)). The match is the Containers view's own, and the cubes stay away when the Docker socket is not set up or the Containers view is switched off.

**Column headings** name the columns View shows and stay in place while the list scrolls (not at phone width). Every heading with a value under it sorts: a click sorts by that column in its natural order. That is Name and Tags A to Z (by the first tag, untagged last), Shortcut the keyed ones first, Usage the most opens in the sparkline's window first, Opens, Last opened and Added highest or newest first, Pinned the pinned ones first, Score the worst first. A second click turns it round. An arrow on the heading shows which way the list runs; **Sort** follows, and picking from **Sort** starts afresh in the natural order. `Enter` or `Space` on a focused heading does the same.

**Column widths.** Drag the left border of a column heading to widen that column, or narrow it; the name column gives way, so the row never outgrows its box. Double-click the border, or press `Delete` on it, to put the column back; the arrow keys move a focused border. Tag chips refit as the width changes: more chips when it is wider, folded into *+n* when it is narrower. The same borders are in the Tags view, the Inbox and the Containers view. Widths are kept per view on the device, not on the server, and a click on a border never sorts.

<a id="113-the-side-panel"></a>

### 11.3 The side panel

<img src="screenshots/manual.md/11-side-panel.jpg" alt="A bookmark's side panel on Details: its head with score, Open, Edit and Re-check, the Details, Health and Usage tabs, the preview card and the edit section open" width="384" align="right">

Focusing a row opens the side panel: **Details**, **Health**, **Usage** and **Tests**, switched with **`1`/`2`/`3`/`4`** or **`[`/`]`**, or **`i`** to open or close the panel itself.

- **Details** edits the bookmark in place: name, URL, page, category, tags (with autocomplete and suggestions), shortcut, note, pin, availability checking and interval. Lists and checkboxes save on change, text fields when you leave them; `Escape` puts the old value back. It also offers **Open** and **Edit in dialog** (`Shift + E`). An **Unsorted** bookmark shows a primary **Promote** button here instead of a page and category ([§11.11](#1111-unsorted-and-promote)).
- **Health** shows the availability mode and interval, **Expected response** ([§12.2](#122-expected-response)), and the reasons a bookmark is flagged, each with the score it costs.
- **Usage** shows opens, last opened and the same activity the dashboard counts.
- **Tests** holds the bookmark's network checks and the one-off tests ([§11.14](#1114-the-tests-tab-network-checks)). The tab carries a dot while a scheduled check is down, and the Health tab says *n checks · m down* with a link to it.

The panel's head carries two menus:

- **✎ on the icon**: **Choose app icon…**, **Use letter** and **Automatic**, the same three a container has, with the one in force ticked. **Automatic** is no icon of the bookmark's own: the app's icon where the icon sets know the address, else the favicon. **Use letter** keeps the letter tile on the dashboard and stops nextDash fetching an icon for it: the background fill and **Refresh all favicons** pass it by. Choosing or uploading an icon later ends it ([§20.4](#204-icons--previews)).
- **⋯ beside the score**: the rest, under headings: **Checks** (detect redirect, reporting, snooze 30 days, merge a duplicate group, while the bookmark has a finding), **Refresh** (title, favicon), **Copies** (open the archived copy, save a local one), **Elsewhere** (share link, show on dashboard), and **Delete** at the foot.

Closed with the mouse (**×** or a click beside it), the row lets go as well, so the arrow keys and `Space` scroll the page again; closed with `Esc` or `i`, the row stays the cursor for the keys. **Details → Address** also offers **Open in new tab**, **Copy URL**, **Share** and **QR code** (`q` on the dashboard opens the same). A bookmark that is a container's web UI says so under **Details → Address → Runs in**, with a link to that container ([§15.2](#152-the-list)).

On a narrow window the rail becomes a drawer and the side panel a sheet. What you filtered to is kept in the address, so a filtered list is a link.

<a id="114-selecting-several"></a>

### 11.4 Selecting several

Tick rows (`x` ticks the row under the cursor, `Shift + X` a range from the last one you ticked; `Ctrl/Cmd + A` or the **Select all** button in the toolbar ticks every bookmark the filter and search show, drawn or not, and a second press clears them again) and the selection bar appears above the list. Ticking does not open the side panel, as in Inbox and Containers. The bar counts what is ticked and offers **Edit…**, **Re-check**, **Mute alerts**, **Export CSV**, **Delete** and **Clear selection**. **Edit…** opens the form for the selection in the side panel (one ticked row opens its own panel): page, category, tags (add, replace, remove), pin all / unpin all, checking and interval, **Mute alerts** / **Unmute**, **Re-check**, **Follow redirects**, **Accept drift**, **Rebuild previews**, **Refresh favicons**, **Save a copy on this disk**, **Export CSV**, and **Delete**. Fields that differ read *mixed*. The slow ones run one page at a time behind a progress bar, wait out a rate limit, and can be stopped. A selection survives a filter change; bulk changes and moves can be undone from the toast.

<a id="115-the-row-menu"></a>

### 11.5 The row menu

The row menu (right-click, `Shift + F10`, or `m`) offers open, copy URL, share, **Promote…** (only on an Unsorted bookmark), edit, checking, health details, **Network checks** (the Tests tab, [§11.14](#1114-the-tests-tab-network-checks)), **Health charts…** (the bookmark's health in large, [§11.9](#119-a-bookmarks-health-in-large)), **Merge…** on a duplicate, filters (only this category, page or tag), and delete.

<p align="center"><img src="screenshots/manual.md/11-row-menu.jpg" alt="The row menu on the Maps bookmark: open in new tab, copy URL, copy name and URL, QR code, edit, checking, health details, health charts, three filters and delete" width="256"></p>
<p align="center"><sub>The row menu (right-click, <kbd>m</kbd> or <kbd>Shift</kbd> + <kbd>F10</kbd>).</sub></p>

<a id="116-keys"></a>

### 11.6 Keys

| Key | Action |
|---|---|
| `j` / `k`, arrows | Move |
| `g` / `End` | First / last row |
| `Enter` / `o` | Open the bookmark under the cursor |
| `i` | Open or close the side panel |
| `1` / `2` / `3` / `4`, `[` / `]` | Details, Health, Usage or Tests in the side panel |
| `e` | Edit in the full dialog |
| `t` | Edit the bookmark's tags in the side panel |
| `m` / `p` / `f` | Move (the side panel, on its Page field) / pin or unpin / show only its tag |
| `s` / `q` | Share / QR code |
| `x` / `Shift + X` | Select a row / a range |
| `Ctrl/Cmd + A` | Select every bookmark shown (again to clear) |
| `d` | Delete (undo is offered) |
| `/` | Search the list |
| `u` | Work through the list |
| `h` | Collection health |
| `l` | That bookmark's health in large |
| `r` | Re-check |
| `c` | Checking, in the Health tab |
| `n` / `z` | Ignore / snooze what the report says |
| `Shift + F10` | The row menu (the Menu key does the same) |
| `Shift + H` | Show or hide the key legend under the list, as on the dashboard |
| `Esc` | Clear the selection, close the panel, then leave the view |

<a id="117-work-through-and-the-header-band"></a>

### 11.7 Work through and the header band

Above the list, **Work through** (**`f`**) takes you through the bookmarks that need a decision, one at a time.

<p align="center"><img src="screenshots/manual.md/11-header-band.jpg" alt="The header band of the Bookmarks view: the title and its line, Work through with its f key, the Collection menu, Tour, the info button and the bookmark count" width="860"></p>
<p align="center"><sub>The header band: Work through, the Collection menu and Tour.</sub></p>

**1. Choose a pile.** It opens on a list of piles, each with its count and a line on what it holds. The pile that needs you most comes first:

| Pile | Holds |
|---|---|
| **Broken links** | Down, refused or not found: fix the address or let them go |
| **Changed or wrong content** | Moved, retitled, or no longer the page you saved |
| **Stale** | Not opened within **count as neglected after**: still worth keeping? |
| **Never opened** | Saved and never used |
| **This list, as it is filtered now** | Every bookmark the list shows, in its order (always last) |

`↑`/`↓` choose, `Enter` starts, `Esc` leaves. Empty piles are left out.

**2. One bookmark at a time.** The card shows the pile and your place in it (*Broken links · 3 of 12*), the bookmark with its page and category, when it was last opened, its preview, and **Why it is here**: the reasons from the health report. The main button follows from the reason:

| Key | Action | What it does |
|---|---|---|
| `p` | **Re-check now** | Main button for broken and changed links. Checks it again; when the problem is gone it counts as *fixed* and leaves the pile |
| `o` | **Open it and decide** | Main button for stale and never-opened links. Opens it in a new tab; also the **Open** button and the title |
| `e` | **Fix the address** | Opens the bookmark form over the card. A save checks the new address, so a link that answers there leaves the pile |
| `d` | **Delete** | Asks first, then moves it to the trash |
| `y` | **Keep** | Fine as it is: this reason will not come up again for this bookmark. Undo it from the side panel's Health tab |
| `z` | **Ignore 30d** | Silences the reason for 30 days, as the row menu's `z` does |
| `j` / `k` | **Skip** / back | Next or previous card, without a decision |
| `Esc` | | Leaves; the list stays as it was |

Re-check stays in the row beside the main button when that button is Open. Keep and Ignore appear only when there is a reason to silence.

**3. The end of a pile.** Work through counts what the run did (fixed, deleted, kept, snoozed) and offers the next pile that still has bookmarks (**Start: …**), or **Back to the list**.

**Ten links, two minutes.** When five or more bookmarks need a decision, a row in the notifications bell says *10 links to review* and names what is waiting, for instance how many are broken or never opened. **Start** runs a session over the worst ten in this same view. It ends with a count of what you dealt with (skipping is not handling) and offers **Another ten** while more are waiting. **Done for today** puts the offer away until tomorrow; **No** on the row puts it away until more links need a decision. Neither touches any bookmark. **Offer to review links** under Behavior → Privacy & sync → Onboarding switches the offer off; link checking itself stays on.

When the row has a preview nextDash could fetch but the bookmark does not store, its reason reads *"Preview fetched, not saved yet"* and a **Save preview** button (**`s`**) writes it onto the bookmark.

Beside it, the **Collection ▾** menu gathers what a whole-collection toolbar used to hold, in groups:

- **Look at**: **Collection health** (`h`, [§11.8](#118-collection-health)) and **Rot report**.
- **Organise**: **Pages & categories**, **Merge duplicate group…** when exactly one group exists, **Turn on checking…** for everything still Off.
- **Checks**: **Retest all**, **Open broken links…**, **Fetch previews…**, **Checking off…**.
- **Export CSV**, **Refresh report**, and **Health settings**.

The menu opens with its first item focused; `↑`/`↓`, `Home` and `End` move through it. When the duplicate groups have shrunk to one bookmark each, **Merge duplicate group…** says *No duplicates left to merge.*

An **ⓘ** beside the menu explains the view, and **Tour** next to it plays a five-step walkthrough of it ([§18](#view-tours)).

<a id="118-collection-health"></a>

### 11.8 Collection health

**`h`**, or **Collection health** in the menu, opens a modal over the list with three tabs:

- **Overview**: a row of key figures (bookmarks, healthy, need attention, average score, never opened, pinned, with a shortcut, with a local copy), the score over time, where bookmarks stand, what is wrong by kind, the score distribution, health by page, checking coverage, monitors and certificates. Cards add **Fix first** (the lowest-scoring bookmarks and why), **When last checked**, **How often opened** and **Why they fail** (the broken ones, by error).
- **Monitors**: a row of figures (down now, average response over 24 hours, outages and total downtime over 30 days, the longest outage, the monitor with the most outages), then fleet cards: uptime across all monitors, the least available over 7 days, what got slower than last week, and outages: which monitors went down, how often and for how long, drawn as a 30-day lane per monitor (the full list behind **Show list**).
- **Trend**: a trend chart over 90 days with series pills (healthy %, score, broken, monitors down, stale, unchecked) and its figures beside it: now, change over the period, lowest, highest, average, spread, days up and down, the biggest rise and fall in a day. Under it, **Every monitor, per day**: a bar a day for the uptime of all monitors together and the day's mean response as a line, with its own figures (checks, days without a miss, lowest and slowest day, uptime over 30 days), and **Uptime by weekday**.

The charts here, in Statistics and in a bookmark's health in large have a time axis and a value axis, a tooltip, a drag to zoom, and the arrow keys with the point read out under the chart (`Shift` steps ten readings); a screen reader gets each chart as a table. On a focused chart, `+` and `-` zoom in and out around the reading and `0` shows the whole range.

It fits one screen, and steps its cards down on a small window.

<details>
<summary>📷 Screenshot: Collection health, Overview tab</summary>

<p align="center"><img src="screenshots/manual.md/11-collection-health.jpg" alt="The Collection health modal on its Overview tab: key figures, score over time, what is wrong by kind and monitor uptime" width="860"></p>

</details>

<details>
<summary>📷 Screenshot: Collection health, Monitors tab</summary>

<p align="center"><img src="screenshots/manual.md/11-collection-health-monitors.jpg" alt="The Collection health modal on its Monitors tab: down now, average response, outages and downtime over 30 days, then uptime across every monitor, the least available bookmarks, what got slower and the outages" width="860"></p>

</details>

<details>
<summary>📷 Screenshot: Collection health, Trend tab</summary>

<p align="center"><img src="screenshots/manual.md/11-collection-health-trend.jpg" alt="The Collection health modal on its Trend tab: the 90-day trend chart with a pill for each series, its figures beside it, and every monitor per day" width="860"></p>

</details>

<details>
<summary>📷 Screenshot: the Bookmarks view filtered on Broken, full page</summary>

<p align="center"><img src="screenshots/manual.md/11-broken.jpg" alt="The Bookmarks view filtered on Broken: three bookmarks with their errors (DNS lookup failed, HTTP 502, HTTP 404), Broken chosen in the rail, and the side panel of one of them" width="860"></p>

</details>

<a id="119-a-bookmarks-health-in-large"></a>

### 11.9 A bookmark's health in large

**`Shift + H`** on a row, or **Health charts…** from the row menu, opens that bookmark's own health in large, with two tabs:

- **Overview**: uptime, response time, days, status codes, outages and the score.
- **Checks**: checks by hour as a heatmap, the certificate, **Kept copies** (how long checks are retained), checks in the last 24 hours, and **Every check**: every check in the period with a search, **Only failures**, and **Export CSV**.

A period select (today, 7, 14, 30 or 90 days) applies across the panel.

<details>
<summary>📷 Screenshot: one bookmark's health in large, Overview tab</summary>

<p align="center"><img src="screenshots/manual.md/11-health-large.jpg" alt="Health in large for one monitored bookmark: its score, the period select, uptime, response time over 30 days, HTTP answers, uptime per day, incidents and the score breakdown" width="860"></p>

</details>

<a id="1110-rot-report"></a>

### 11.10 Rot report

**Rot report**, under the Collection menu, lists what has gone, what has moved or been rewritten, what has failed for over a month, what is broken and never opened, and what broke this week.

<a id="1111-unsorted-and-promote"></a>

### 11.11 Unsorted and Promote

**Unsorted** holds bookmarks kept from the inbox with no page yet ([§13.5](#135-keeping-a-link-unsorted-and-promote)). They stay off the dashboard, the tag cloud, smart collections and the health summary, but the **Views** block in the rail always shows the Unsorted count, and search reaches them while *Search unsorted bookmarks* is on.

- Opening the Unsorted view swaps the pool: the filters, the search box and the bulk actions work on it exactly as they do on the filed library.
- An Unsorted bookmark's side panel shows a primary **Promote** button in place of a page and category; the row menu has the same entry. Both open the bookmark form, titled **Promote bookmark**, on the last page of the dashboard. Pick a page and category and **Save** files it there.
- The **Unsorted widget** ([§16.1](#161-the-kinds)) also opens the Bookmarks view on Unsorted, with that bookmark's side panel already open.

<a id="1112-pages-categories-modal"></a>

### 11.12 Pages & categories modal

**Manage** beside Pages or Categories in the rail, or **Pages & categories** in the Collection menu opens a modal over the list for dragging, moving, merging and tidying pages and categories without leaving the Bookmarks view.

<p align="center"><img src="screenshots/manual.md/11-pages-categories.jpg" alt="The Pages and categories modal on its Categories tab: a search, the sort, the page Home, Add category, and the categories and widgets of that page with their bookmark counts and drag handles" width="840"></p>
<p align="center"><sub>Pages &amp; categories, on the Categories tab.</sub></p>

<a id="1113-addresses"></a>

### 11.13 Addresses

```
#bookmarks[/<page>]?q=&cat=&filter=&health=&tag=&sort=&rev=&group=
#unsorted
#health                      → redirects here, on Broken
```

`health=` takes one of the Health filter keys (`broken`, `content`, `duplicate`, `stale`, `unused`, `unchecked`, `monitored`, `certificates`, `healthy`, and a few more reachable only from Collection health, such as `drift`); `q=` is a search term; `rev=1` turns the sort round. `Shift + U` and the address `#unsorted` open the view on Unsorted directly.

<a id="1114-the-tests-tab-network-checks"></a>

### 11.14 The Tests tab: network checks

> [!NOTE]
> **In short:** the **Tests** tab (`4`) of a bookmark's side panel tests the bookmark's own host: is the port open, does it answer a ping, what do its DNS records say, how long is its certificate good for, what does it answer to an HTTP request or a JSON value. Add a **check** and it runs on a schedule with a history and alerts; use **Run once** to look right now and save nothing.

A **check** watches one thing about one bookmark. A bookmark can carry up to six. Six kinds exist:

| Kind | Asks | Up when |
|---|---|---|
| **TCP** | Does the port accept a connection? | It connects. Slower than **Slow from** counts as *slow*, still up |
| **Ping** | Is the host reachable, and how fast? 1 to 10 echoes | The loss stays under **Down from loss** (50 % by default) |
| **DNS** | One record type of the host: A, AAAA, CNAME, MX, TXT, NS or CAA | A record exists, and one matches **Expected value** when you set it (a TXT record may contain it) |
| **TLS** | The certificate a port presents: chain, version, days left | The chain verifies against the system's trusted roots |
| **HTTP detail** | One GET with the timeline (DNS, connect, TLS, first byte, download), the redirect chain and the headers | The final status is **Expected status** (200–299 by default; `200`, `200-299` and `200,301` work) and an **Expected header** is present, when set |
| **JSON** | One value in a JSON answer | The value at the path meets the operator: *is equal to*, *is not equal to*, *is more than*, *is less than*, *contains* or *exists* |

**What it looks at.** Always the bookmark's own host: its address, or the port and path you give on the check. There is no free host or port field, and no traceroute or port scan, by design ([Safety](#safety-of-network-tests) below). **HTTP detail** and **JSON** may name a **path** on the same host (`/health`, `/api/health`), never another address.

#### What the tab shows

At the top, three tiles under **Overview** give the picture: **checks** (how many are scheduled), **down** (how many fail now) and **up 24 h** (the average of their last 24 hours; checks that are off or not measured are left out). Under **Checks** each check is an accordion row with its name, state, cadence and last result; opened, it shows the uptime strip and sparkline (the same ones Health draws), how long it has been down, and for a failure a block that says what to do about it. A small **ℹ** beside the headings, the Run once accordion and the form's Type, Planning, Time-out, Slow from and Alerts fields opens a short card; `Esc` or a click outside closes it.

<p align="center"><img src="screenshots/manual.md/11-tests-tab.jpg" alt="The Tests tab of the GitLab bookmark: three tiles reading 1 check, 0 down and 87.8 % up in 24 hours, a Ping check opened with its uptime strip, its response-time chart over 24 hours with the average, slowest and failed counts, and the last result and interval" width="340"></p>
<p align="center"><sub>The Tests tab: the tiles, a check with its uptime strip, and Run once below.</sub></p>

<p align="center"><img src="screenshots/manual.md/11-tests-tls.jpg" alt="The Tests tab of the Home Assistant bookmark: a TLS 443 check in the Warning state, with a yellow dot and the note that the certificate expires today" width="340"></p>
<p align="center"><sub>A certificate close to expiry reads Warning, with a yellow dot.</sub></p>

**Response time.** A check that measures milliseconds (TCP, Ping, DNS, HTTP detail and JSON) shows its last day as a small line next to its name in this tab, in the **Network tests** widget and on the bookmark's preview card. Open a check in the Tests tab to see the chart: its response time over **24 h**, **7 d** or **30 d**, with the **Slow from** limit as a dashed line and failed checks marked along the bottom, and under it the **Average**, the **Slowest** and how many checks **Failed**. Nothing extra is stored: the chart reads the history the checks already keep. The last three days are in two-hour steps; from there back each day is one point, so the 30 d chart shows no peaks within a day. A range with no measurements says *Nothing measured in this range yet.*

<p align="center"><img src="screenshots/manual.md/11-tests-trend.jpg" alt="The Tests tab of the GitHub bookmark: a TCP check opened on its response-time chart over 24 hours, with the 24 h, 7 d and 30 d buttons, a line around 26 ms with one slow reading at the end, and under it the average, the slowest and the failed counts" width="340"></p>
<p align="center"><sub>A check opened on its response time: 24 h here, with 7 d and 30 d one tap away.</sub></p>

| State | Means |
|---|---|
| **Up** | The check passed |
| **Down** | The check failed and the retries ran out; the row names the cause (no such name, time-out, refused, certificate, content, status) |
| **Warning** | Up, with something to do: a certificate with few days left |
| **Slow** | Up, but slower than **Slow from**. Never sent as down |
| **via TCP** | A Ping that could not use ICMP and connected over TCP instead; it says the host answers, not how fast ICMP is |
| **Not measured** | The check says nothing about the network right now: Ping is off or ICMP is not allowed, the address guard refused the host, or the install is the demo. It is no outage: no alert, no effect on uptime |
| **No result yet** / **Not scheduled** | It has not run yet / its planning is **Off** |

#### Adding a check

**Add check** opens a form in three steps: **1 · Type**, **2 · What to check** (port, record, path, expected value … depending on the kind) and **3 · Planning and alerts**. A **What this does** text under the form spells out the rule in plain words, and **Test first** runs the form once before you save it. `Esc` closes it.

<p align="center"><img src="screenshots/manual.md/11-tests-add-check.jpg" alt="The Add check form for a DNS check: Type, Record, Resolver, Expected value, When the records change, Name, Planning, Time-out and Alerts" width="340"></p>
<p align="center"><sub>Add check, here for a DNS check: what to check, then planning and alerts.</sub></p>

- **Planning**: *Like the bookmark* uses the bookmark's own interval; pick an interval of your own (5 minutes to 24 hours) to give the check one; **Off** keeps the check without running it.
- **Time-out** (1 to 10 seconds) and **Slow from** (milliseconds; empty turns the flag off).
- **Alerts on** uses the bookmark's retries, quiet hours and maintenance windows, and sends a recovery; **Muted** keeps the history but sends nothing. A check has its own alert, so its recovery never closes the bookmark's HTTP outage, and a webhook or push message names the check.
- A check on another host than its bookmark is refused until **Config → Monitoring → Checks** allows it ([below](#network-checks-config)).

Checks run in the server's monitor loop together with the bookmarks' own checks: at most 25 per round (the one waiting longest first), one request in flight per host, a failure confirmed once before it counts, held back while the server itself looks offline, and marked inside maintenance windows. A check keeps its last 800 raw samples and the daily summaries behind them, so the 30-day figures stay whole.

#### Run once

**Run once** (an accordion in the tab) sends one test from the nextDash server right now. Nothing is saved and nothing alerts, but it uses the same safety guard as a scheduled check. Pick the kind: TCP, Ping, DNS (with the record and the resolver), TLS, HTTP detail or JSON (path, value, operator, expected value, credential). **Save as scheduled check…** turns what you just tested into a check. A host that is already being tested says so, and more than six tests a minute from one client are refused (*Too many tests. Wait a minute and try again*).

<p align="center"><img src="screenshots/manual.md/11-tests-run-once.jpg" alt="The Run once accordion after an HTTP detail test: the status 200, HTTP/2, 213 ms total and 34.2 KB chips, the timeline as bars for redirects, DNS, connect, TLS, first byte and download, the redirect chain, the first three headers, and the buttons Save as scheduled check and Run again" width="340"></p>
<p align="center"><sub>One HTTP detail test: the timeline, the redirect chain and the headers.</sub></p>

#### DNS in detail

- **Resolver.** *System* (the server's own resolver), **1.1.1.1** or **8.8.8.8**: these two and no free address, which would turn the server into an open DNS proxy. A fixed resolver is asked over UDP with a TCP retry, and the result carries a chip, **DNSSEC validated** or **DNSSEC not validated** (information only: a check is never down for it); the system resolver says *DNSSEC unknown*. CAA is asked from the nameservers in `/etc/resolv.conf` when you use the system resolver.
- **TTL.** Every record shows its TTL in a column; the TTL is not part of the change test.
- **When the records change** (drift). The first run stores the record set as a baseline. A later, different set (order and TTL ignored) shows as **DNS changed** on the check, with the difference (`MX +mail2.example.org`), and as a quiet row in the bell with **Tests** and **Accept**. The check stays up until you accept. **Accept** makes the stored set the new baseline without touching the network. It starts on for MX, TXT, NS, CAA and CNAME and off for A and AAAA, which often rotate behind a CDN. A name with more than 30 records still drifts correctly: the fingerprint covers up to 500, only 30 are shown.

#### TLS in detail

The handshake runs against the check's port: its own, else the port of an https bookmark address, else 443; the bookmark's host is the server name. A chain that does not verify is down (class *certificate*), and the unverified certificates are still shown (up to 5, with subject, issuer, validity and names). **Warn at or below (days)** (1 to 120, 14 by default; exactly 14 days left already warns) turns a valid certificate into a **Warning** and sends one expiry notice at each mark of a ladder derived from it (14, 3 and 1 days by default), apart from the host certificate warnings of [§12.4](#124-alerts). A mail or FTP port speaks plain text first: on 25, 587 and 2525 (SMTP), 143 (IMAP), 110 (POP3) and 21 (FTP) the check asks for STARTTLS before the handshake, and any other port that greets like one of these is tried again over STARTTLS. The result then shows the protocol (*SMTP STARTTLS*). A server that refuses STARTTLS is down with its reply.

#### HTTP detail and JSON

HTTP detail shows the timeline as a bar, the redirect chain (up to 10 hops; a hop to a private address is shown as *blocked* and not followed unless local addresses are allowed) and the first headers. It keeps its own history, apart from the bookmark's own HTTP check. **JSON** reads at most 1 MB and looks up the **path** with dots for objects, `[0]` for a list position, `[name=api]` to pick an entry and a trailing `#` to count (`services[name=api].up`, `items#`). It is down on a non-2xx status, on an answer that is not JSON or is too large, on nothing at the path, and on a value that does not fit.

**Credentials.** A check may use a sign-in stored on the bookmark (Health → Expectations). It goes only to the scheme and host:port of the bookmark itself, never to another host, never after a redirect elsewhere, and never into a result, a sample, the activity log or an MCP answer. **Redaction.** A value under a path that names a token, key, secret or password (or pass, auth, session, cookie, hash and the like) shows as `[hidden]`, and with a credential on the request a text value shows only as *string (n chars)*. Failure sentences do not carry the address that was asked for.

<a id="ping-in-docker"></a>

#### Ping in Docker

Ping needs ICMP. In a Docker bridge network it normally works. When it does not, **Ping** falls back to a TCP connection and shows **via TCP**; the Tests tab and **Config → Monitoring → Checks** say so and show the snippet to copy. To allow ICMP:

```yaml
services:
  nextdash:
    sysctls:
      net.ipv4.ping_group_range: "0 2147483647"
```

Restart the container afterwards. With `network_mode: host` the setting belongs to the host: run `sysctl -w net.ipv4.ping_group_range="0 2147483647"` there (on Unraid, add `--sysctl net.ipv4.ping_group_range="0 2147483647"` to *Extra Parameters*, or set it on the Unraid host when the network is *host*). The `NET_RAW` capability does not help the default unprivileged user; it helps only with `NEXTDASH_RUN_AS_ROOT=1`, where the container's default `NET_RAW` lets nextDash send raw ICMP itself. Both compose files in the repository carry the snippet, commented out.

#### On the dashboard, in the bell and on the status page

- **Rows.** A bookmark row can show its checks as chips (type and a status dot) in the tag cluster: problems first, then the tags, the rest as **`+n`** with a popover. A click on a chip opens the Tests tab; the row's context menu offers **Network checks** for the keyboard. **Config → Monitoring → Checks → Check status on dashboard rows** chooses **Only problems** (the default), **Always** or **Never**, and works without a reload. With **Never**, or with network checks off, nothing is fetched.
- **Widget.** The **Network tests** widget ([§16.1](#161-the-kinds)) shows chosen checks.
- **Bell.** A scheduled check that is down, and one that came back within 24 hours, sit in the bell with **Health** (opens the bookmark) and **Mute**; a DNS change is a quiet row with **Tests** and **Accept**. A check that is not measured never gets a row.
- **Status page.** A service can list the network checks of its bookmark: tick them per service under **Config → Status page** ([§12.7](#127-the-status-page)).

<a id="network-checks-config"></a>

#### Config → Monitoring → Checks

The **Network checks** panel holds:

<p align="center"><img src="screenshots/manual.md/17-net-checks-config.jpg" alt="Config, Monitoring, Checks: the Network checks panel with the master switch, Ping set to Auto, the ceiling of 200 checks, the dashboard-row setting, the ICMP status and a table of the four checks in the install with their type, bookmark, host, interval, last result and state" width="860"></p>
<p align="center"><sub>Config → Monitoring → Checks: the switches and the table of every check.</sub></p>

| Setting | Does |
|---|---|
| **Network checks on bookmarks** | The master switch (on). Off pauses scheduling and keeps the history |
| **Ping** | *Auto: ICMP, with TCP as the fallback* (default), *TCP only* or *Off* |
| **Let a check name another host than its bookmark** | Off by default. With it off, a check that already has such a host stays, does not run and can still be switched off, muted or deleted |
| **Most scheduled checks** | The ceiling for the whole install (200 by default, up to 1000); nothing is turned on past it |
| **Check status on dashboard rows** | *Only problems*, *Always* or *Never* |

Under them a status block says whether **Ping (ICMP)** *works*, is *blocked* (with the `ping_group_range` snippet to copy), has *not been tried yet* (nextDash finds out the first time a Ping check runs) or is switched off, and how many checks are scheduled (*n of max*). Below it a table lists **every check** in the install: type, bookmark, host, interval, last result, status, on and muted, problems first. Tick rows to **Turn on** or **Turn off** several at once; a click on a row opens the bookmark on its Tests tab. The MCP tools for network checks have their own switch, **Network tests**, under Data & backups → Webhooks → MCP access ([§24.6](#246-the-mcp-endpoint)).

<a id="safety-of-network-tests"></a>

#### Safety

Network checks send real traffic from the server, so they are restricted:

- **The address guard.** Every connection, ping and lookup goes through the same guard as previews and favicons, with the resolved address pinned. With **Allow localhost & private-network bookmarks** off ([§24.3](#243-local-addresses-and-outgoing-requests)) a host that points at a private address is refused, and that includes the carrier-grade NAT range (so Tailscale addresses), `0.0.0.0/8`, `198.18.0.0/15`, `240.0.0.0/4` and IPv6 forms that embed a non-public IPv4 address. A refusal reads *Host blocked by the address guard*; your own Tests tab adds where the host points (*Resolves to 192.168.1.20*), a notice, webhook or MCP answer never does, and the check shows **Not measured**, not Down.
- **Host and port come from the bookmark** or from a check stored on it, never from a free field. No traceroute, no port scan, and no way to name another host through the API or the MCP tools.
- **Rate limits.** At most six one-off tests a minute per client, one test per host at a time, 25 scheduled checks per round, six checks per bookmark and the install-wide ceiling. The server's other outgoing limits are in [§24.3](#243-local-addresses-and-outgoing-requests).
- **The demo** runs no test at all: the checks you see there are seeded.
- **The server owns the checks.** A page save, import, template or restore never takes checks from what a browser sends.

<sub>[↑ Contents](#table-of-contents)</sub>

---

<a id="12-checks-health"></a>

## 12. 💓 Checks & health

> [!NOTE]
> **In short:** set a bookmark to **Off**, **Periodic** or **Monitor** and nextDash checks it for you. Expected response and drift catch pages that answer but are wrong, and alerts and maintenance windows decide who hears about it.

How a monitored bookmark works, in short:

```mermaid
flowchart LR
    Up["✅ Up<br>the page answers"] -->|"no answer, a few checks in a row"| Down["❌ Down<br>you get an alert"]
    Down -->|"answers again"| Back["✅ Up again<br>you get a recovery alert"]
```

Besides a bookmark's own check, a bookmark can carry **network checks** (TCP, Ping, DNS, TLS, HTTP detail, JSON) with their own history and alerts: see the Tests tab, [§11.14](#1114-the-tests-tab-network-checks).

During a maintenance window ([§12.5](#125-maintenance-windows)) nothing is sent. A page that still answers but changed what it says is flagged as drift ([§12.3](#123-drift)).

<a id="121-availability-modes"></a>

### 12.1 Availability modes

Every bookmark has one of three modes:

| Mode | What happens |
|---|---|
| **Off** | Never checked |
| **Periodic** | Checked now and then; flagged when broken |
| **Monitor** | Checked by the server on its own interval (5 minutes to 24 hours, default 15 minutes), with 30 days of history, uptime, outages and alerts. Includes everything Periodic does. |

Set the mode in the bookmark form, the Bookmarks view's side panel, the right-click menu, with **`c`** on the dashboard or in the Bookmarks view. On a monitored row the menu also shows the **check interval**: 5m, 15m, 30m, 1h, 6h or 24h.

**A round has ten minutes.** Checks on one host are done one at a time, so many addresses on one machine that is down can take longer than that. The ones left over go first in the next round, and the server log says how many did not finish and how many since start (**v1.35.0**).

**Nothing checked at all?** In the Bookmarks view, pick **Unchecked** under Health in the rail, tick every row with `X`, and set the checking to **Periodic** under **Edit…** ([§11.4](#114-selecting-several)).

**Config → Monitoring** holds the rest, on three tabs:

| Tab | Group | Settings |
|---|---|---|
| **Checks** | **Checks in this browser** | How often, skip fast pings, **Retries before offline** (1–10) and **Delay between retries (ms)** (100–3000, 450 by default; it only applies while retries are still running) |
| | **Checks on the server** | Re-check in the background (on by default) and how often, the **check timeout** (5–30 s), **spot pages that answer 200 but say "not found"**, **Serve uptime badges** and when certificate warnings start |
| | **Monitored bookmarks on the dashboard** | How much they stand out: only when there is a problem (default), always, or never |
| **Notifications** | **Downtime alerts** and **Browser notifications** | See [§12.4](#124-alerts) |
| | **Reminders** | See [§12.5](#reminders) |
| | **Weekly digest** | See [§12.4](#weekly-digest) |
| **Schedules** | **Maintenance windows** and **Quiet hours** | See [§12.5](#125-maintenance-windows) |

**An old check.** The age shown in the Bookmarks view's summary (*Last check*) is the time of the newest real check, not of the last time the page was drawn. When it is a week old and re-checking in the background is off, a corner card offers to re-check now or every day ([§4](#corner-cards)).

<img src="screenshots/manual.md/12-health-tab.jpg" alt="The Health tab of a monitored bookmark: the score, the checking mode and interval, a bar for each of the last checks at 100 % with the response time, and the sections Why, Score breakdown, Checking, Monitor & history and Expectations" width="384" align="right">

**What a check records.** A failure stores its cause: DNS, timeout, refused, TLS, redirect, content or an HTTP status. A failed check is tried again five seconds later and only counts if that fails too. A page that asks *are you a robot*, a rate limit or anything else unclear reads as **unknown**, not broken. Certificates are read from every HTTPS check.

**How long it has been failing.** The first failure of a run is kept, and the next check that passes clears it. A failing row says *failing for 3 weeks*, and hovering shows the day it first failed; a monitored bookmark says how long it has been down instead. When the site only refused our checks (a 403, a bot check), the row says *not answering us for…* rather than calling the page dead. The side panel's Health tab (*Broken · 3w*), the link preview card, the **Rot report** ([§11.10](#1110-rot-report)) and the Statistics figure *longest-standing break* ([§19](#19-statistics)) draw on the same date.

**Services behind a sign-in.** On a bookmark's Health tab, **Expected response** offers:

- **Address to check instead**: for example a status endpoint, while the bookmark keeps its own address.
- **Sign in with**: a stored sign-in. Sign-ins are created in a Custom widget's settings and kept in their own file, outside backups unless you include stored tokens. A sign-in is never sent when a check is redirected to another host.
- **Accept a certificate this machine does not trust.**

**When this server has no connection.** If a round of checks reaches at least ten different sites and nearly all of them fail with a lookup, timeout or refused-connection error at once, the problem is the server's own connection rather than ten dead sites. This happens when nextDash starts before the machine is online. nextDash then holds those failures back: nothing is marked broken, no sample is added, no alert or incident is opened, every bookmark keeps its earlier status, and the Bookmarks view says *No connection from this server since …*. The round is tried again a minute later. Addresses on your own network (IP addresses, `.lan`, `.local`, single-label names) are never held back, and anything that answers is recorded as usual. If the outage lasts more than half an hour, failures are recorded normally.

**The first 15 minutes after a start.** When nextDash has just started, your own services may not be up yet. During the first 15 minutes a bookmark's first failed check, whatever the address, is not recorded: it gets no broken status, sample, alert or incident, and keeps its earlier status. If the same bookmark fails again at least 45 seconds later it is recorded; if it answers, nothing was ever marked. Only unattended checks wait (the monitors, the scheduled recheck and the checks the dashboard asks for); **Retest all** records at once. A service that is really dead is recorded a minute or two later than usual, in that window only. `NEXTDASH_HEALTH_STARTUP_GRACE` sets the window (for example `5m`), and `0` switches it off. Docker, Glances and Unraid are not affected.

<p align="center"><img src="screenshots/manual.md/12-offline-guard-timeline.svg" alt="Two timelines. Top, the offline guard: a round of checks that reaches ten or more sites with at least 80 percent failing is held back and tried again a minute later, round after round, and only after 30 minutes are failures recorded. Bottom, the first 15 minutes after a start: a bookmark first failed check is held, and a second failure at least 45 seconds later is recorded, while an answer means nothing was ever marked. A marker walks along each line, then the loop starts again" width="720"></p>
<p align="center"><sub>Held back, then recorded: the two rules that keep a start-up from filling the list with false breaks.</sub></p>

<a id="122-expected-response"></a>

### 12.2 Expected response

On a monitored bookmark, **Expected response** opens a panel:

- **Text the page must contain**: a phrase that only appears when the page works. **Fail if present instead** reverses it.
- **Status codes that count as healthy**: `200`, `200-299`, `200,301,401`. By default anything below 500 counts. A code that cannot be read is ignored.
- **Watch for redirects, retitling and rewrites**: drift ([§12.3](#123-drift)).
- **Do not alert me about this bookmark**: muting ([§12.4](#124-alerts)).

<p align="center"><img src="screenshots/manual.md/12-expected-response.jpg" alt="The Expectations section open: address to check instead, sign in with, accept a certificate, text the page must contain, status codes that count as healthy, watch for redirects and do not alert me, with Save and Cancel" width="358"></p>
<p align="center"><sub>Expected response, in the Expectations section of the Health tab.</sub></p>

Failures of these tests go to the **Content** filter, not Broken. Clearing both test fields clears the failure.

<p align="center"><img src="screenshots/manual.md/12-check-verdict.svg" alt="A check runs through three gates. The request: no answer from DNS, a timeout, a refused connection or TLS gives Broken, after a retry five seconds later. The status code must be on your list of healthy codes, by default anything below 500, or it is Broken with an HTTP status. The optional page text, a phrase the page must or must not contain, sends a failure to the Content filter, not Broken. Passing all three is healthy. A robot check or rate limit reads as Unknown. A dot travels along the gates" width="720"></p>
<p align="center"><sub>How a check reaches its verdict.</sub></p>

**The same address on two pages.** It is checked once per round. A copy with its own expected response, drift setting, check address or credential is checked with those too, and gets its own result; uptime, history and alerts stay one per address, from the first copy.

**Pages that say "not found" with a 200.** With **Spot pages that answer 200 but say "not found"** on, a monitored check reads the title and opening text for a not-found message in five languages, and once a day per site asks the host what it does with an address that cannot exist. A site that sends everything to a sign-in page is left alone.

<a id="123-drift"></a>

### 12.3 Drift

**Drift** notices a page that still answers but is no longer the page you saved. Tick **Watch for redirects, retitling and rewrites** on a monitored bookmark. The next check becomes the **baseline**; every later check is compared with it.

- **Redirect drift**: the link lands somewhere else. http→https, `www.`, trailing slashes and tracking parameters are ignored.
- **Title drift**: the title changed. Titles like *Domain for sale* or *404* are named outright.
- **Content drift**: the text became a different page.

One finding per check, in that order. The row badge reads *Moved*, *Retitled* or *Changed*; the **Drift** filter (reached from Collection health → what is wrong, by kind, or `#bookmarks?health=drift`) lists them. A page that returns to its baseline clears itself. **Accept drift** on selected rows clears the finding and drops the baseline, so the next check records the page as it is now. Drift reads the page body, so it is opt-in and for monitored bookmarks only.

<p align="center"><img src="screenshots/manual.md/12-drift.jpg" alt="A Work through card for a retitled page: the bookmark Wiki with a yellow Retitled badge, its description, Why it is here: The page changed, and Re-check now, Fix the address, Delete and Skip" width="552"></p>
<p align="center"><sub>A page that changed, met in Work through; the badge says which kind of drift.</sub></p>

<a id="124-alerts"></a>

### 12.4 Alerts

**Downtime alerts** (Monitoring → Notifications) post when a monitored bookmark goes down and again when it recovers, with how long it was down.

| Service | Needs |
|---|---|
| **Slack**, **Discord** | Webhook URL |
| **Telegram** | Bot URL and chat ID |
| **Gotify**, **ntfy** | URL |
| **Pushover** | Application token and user key |
| **Apprise** | The notify URL of a configuration key on your apprise-api (`http://apprise:8000/notify/<key>`), and optionally a **Tag** |
| **Raw JSON** | Your own receiver's URL |

- **Apprise** passes an alert on to everything it reaches (mail, Matrix, Signal, Teams and a hundred more) and keeps those services' passwords itself. A **Tag** sends only to the destinations that carry it. **Send test alert** explains Apprise's refusals: 424, it could not deliver or no destination had the tag; 404, there is no configuration under that key.
- **Alert after**: failures in a row before a bookmark counts as down (default 3, 1–10).
- **Send test alert**: sends one made-up failure the same way a real one goes.
- **ntfy** alerts carry **Open link** and **Health** buttons, and a failure is sent at a higher priority than a recovery. Fill in **Address of this dashboard** for the Health button; it links to `/#health`, which redirects into the Bookmarks view.
- Local addresses are refused unless *Allow local bookmarks* is on.
- **Many at once**: when a host takes many bookmarks down together, the alerts are collapsed into one message. Certificate warnings are always separate.
- **Certificates**: by default warnings at 30, 7 and 3 days before expiry; **Warn about certificates** (Monitoring → Checks) offers *Default (30 days ahead)*, *n days ahead* (3 to 120) or *Only when expired*, and the two later warnings follow in the same proportion. Short-lived certificates, such as Let's Encrypt's six-day ones, renew themselves and sit inside every warning window, so for them choose *Only when expired*. One host can have its own rule: in a bookmark's **Expectations** panel, **Certificate warning for {host}** takes *Follow the global setting* or any of the choices above, applies to every bookmark on that host and beats the global setting. Pick *Never warn* there to leave a host out altogether: it is not listed and sends no alert, even once its certificate has expired; the global setting has no such choice. The field shows for any bookmark whose check found a certificate, also one saved as `http://`. **Certificate rules** in the rail of the Bookmarks view lists the hosts that have one. They go through the same channels, and to any webhook subscribed to `health.cert-expiring` ([§20.3](#203-webhooks)).
- **Domains**: the registration behind your bookmarks, looked up through the registries' public RDAP service. On by default; **Monitoring → Checks → Look up when my domains expire** switches it off. Only the domain names of checked and monitored bookmarks are looked up, one request per domain a day, and each name goes to the registry of its extension (Verisign for `.com`, for example). Warnings come at 60, 7 and 3 days (**Warn about domains** moves the first), by the same channels, and to any webhook subscribed to `health.domain-expiring`. Not every registry publishes a date: `.nl` answers without one, and `.de`, `.io`, `.be`, `.eu` and a few others have no RDAP service. Those domains are listed as having no date, and nextDash cannot warn about them by itself. If you know the date, type it in: open the bookmark in the Bookmarks view, its Health tab and **Expectations**, and fill in **Registration of {domain} expires on** with the date from your registrar. The date belongs to the registered domain, so every bookmark on it shares it, and nextDash then warns at the same marks as for any other domain. Empty the field to remove it. The field only shows for a domain whose registry gives no date: when a registry does, its date is used and there is nothing to type. In the Bookmarks view a bookmark whose domain is close gets a **Domain** badge, and the **Domains** filter lists them.

<a id="muting-one-bookmark"></a>

**Muting one bookmark.** Tick **Do not alert me about this bookmark** in its Expected response panel. It is still checked and shows as down with a *Muted* badge; only the message is held back. Un-muting during an outage still alerts. **Mute alerts** and **Unmute** in the Bookmarks view's selection bar change several rows at once.

**One alert for a server and what runs on it.** Under **Depends on**, in the same panel, pick the monitored bookmark this one runs on, such as Proxmox for Jellyfin. While that one is down you get one alert, *Proxmox is offline (timeout), and 8 services depend on it*, and later one that it is back. The services on it send nothing in the meantime, webhook events included; they are still checked and still show as down. A service that stays down after its server is back gets the usual number of checks and then sends its own alert. It goes one level deep: a bookmark that depends on another cannot be depended on itself. The choice does not count while the server's bookmark is muted, no longer monitored, or has a new address; pick it again after changing the address.

<details>
<summary>📷 Screenshot: Depends on</summary>

<p align="center"><img src="screenshots/manual.md/12-depends-on.jpg" alt="The Depends on field with a monitored bookmark chosen, and the note that you get one alert for that one and none for this one" width="360"></p>

</details>

<a id="browser-notifications"></a>

**Browser notifications** reach a device even with nextDash closed. Switch them on from the dashboard card or under Monitoring → Notifications, then press **Enable on this device** and allow notifications. A test notification follows. **Contact address for push services** (under Monitoring → Notifications, with these settings) is an address push services can reach you at if a notification is misused; some of them require one.

| Notifies about | Default |
|---|---|
| Downtime and recovery | On once enabled |
| Automatic backup results | Off |
| A new release | Off |

They need a secure context: Safari and every browser on iPhone and iPad require HTTPS (not `http://localhost`); desktop Chrome, Edge and Firefox also accept `http://localhost`. On iPhone and iPad, add nextDash to the home screen first. Subscriptions live in `data/push-subscriptions.json`; deleting it unsubscribes every device. **Show the invitation again** brings the card back.

<details>
<summary>📷 Screenshot: the downtime alert settings</summary>

<p align="center"><img src="screenshots/manual.md/12-alerts.jpg" alt="Config, Behavior tab: the Downtime alerts card with service, webhook, Alert after and Send test alert, above the Maintenance windows card" width="860"></p>

</details>

<a id="weekly-digest"></a>

**Weekly digest.** Once a week nextDash sums up what needs you: links that broke, certificates that run out soon, container updates, what is worth tidying up, bookmarks nobody opens, links waiting in the Inbox, and what you opened most. It goes out on **Monday at 08:00** by default, in the time zone of the quiet hours, and cannot be switched off. A fresh install gets its first digest after at least a week: a digest is only sent when its slot falls seven or more days after the install.

- **Where it arrives**: every week as a card, *Your week in nextDash*, that waits in the notifications bell once per digest and names the one or two things that matter most; and as a browser notification when those are on, through the service under **Downtime alerts**. A digest that falls in quiet hours waits until they end; one that came due while the server was off goes out once, when it starts. A week with nothing to say sends nothing.
- **The card**: **Read the digest** opens the window. **Snooze 1 day** hides the card until tomorrow. **Got it** marks it seen; unless you opened the window, the card returns once the next day and once the day after, and then stays away until the next digest. Progress, snooze and reminders are kept per browser.
- **Reading it**: the window opens with the week in a few plain sentences. They give what is broken or running out first, then how long your checks were up and how often you opened bookmarks, each against the week before; the notification starts with the same sentences. A week with nothing to say leaves them out. Along the top is the week in figures: bookmarks opened, bookmarks added, uptime with the number of outages, and the links in the Inbox with how many are new, each next to the week before (▲ and ▼, green when it went the better way). A figure with nothing behind it is left out, so a new install shows a short row. The Overview carries two charts: **Bookmarks opened per day** as seven bars, and **Uptime per day** as a line. Lines that show a number of days spell them out (*3 days left*, *down for 2 days*). The window opens on an **Overview**, one line per part saying where it stands, and lists the parts on the left in three groups: **Needs you** (broken links, certificates, domains, container updates), **Tidy up** (the checkup, never opened, not opened in 30 days) and **Good to know** (the Inbox, most opened, what is new in nextDash), with a sentence on top that names what matters most. The part you pick is shown in full on the right: what it means, the names behind the count with what matters about each: a broken link with its page, since when it is down and what the last check said; the most opened with how often; never opened with their page; not opened lately with how long ago; the Inbox with how long its oldest link has waited; certificates and domains as bars of days left; and a button to the view where you deal with it: **Open in Bookmarks** (with **Work through** for the broken links), **Open Containers**, **Start the checkup**, **Review**, **Open Inbox**, **Open What's new**. The close button at the top and **Close** at the bottom are always in view; only the middle scrolls. After a part's button the digest shrinks to a bar in the bottom-left corner: *Weekly digest · 1 of 4 done*, and **Next** for the one after; it closes itself once every part is opened. Its **×** asks first, because the digest may still hold something important: **Keep it** or **Close until Monday**. Clicking the push notification opens the same window.
- **Setting it up**: Monitoring → Notifications → **Weekly digest**: **On** (the day), **At** (the hour), and which parts go in (**Include container updates**, **Include most opened, unused and Inbox**, **Include what is new in nextDash this week**, **Include what the watched feeds published**); broken links and certificates always stay. The figures along the top follow the parts: uptime and outages stay with the broken links, while the opens, the added bookmarks and the Inbox go with **Include most opened, unused and Inbox**. **The latest digest → Show** opens the last one again, as does the digest panel in Config → Overview; **Send a proof digest now → Send** builds one from today's data and sends it, without moving the week's own digest.

<p align="center"><img src="screenshots/manual.md/12-weekly-digest.jpg" alt="The weekly digest window: the week in figures along the top, the Overview chosen on the left above three groups of parts (Needs you, Tidy up, Good to know), and on the right one line per part saying where it stands" width="860"></p>
<p align="center"><sub>The weekly digest: the week in figures on top, the Overview on the right.</sub></p>

On the day the digest comes out it goes first, and the daily review card ([§4](#corner-cards)) waits, because both offer the same broken and unopened links.

<a id="the-checkup"></a>

**The checkup.** One guided round through what is worth tidying up, on top of the Bookmarks view: type `:checkup`, pick **Checkup** in the Bookmarks view's menu, or press **Start the checkup** in the weekly digest. The steps are dead links, duplicates, bookmarks never opened or gone stale, categories and pages with nothing in them (hidden and snoozed bookmarks count as present, and a page with only widgets is not empty), and widgets that show an error or no data right now. A step with nothing to do is skipped, every step uses the actions you already know (delete, merge, move, edit) with their confirmation and undo, and nothing is removed before you have seen it.

<p align="center"><img src="screenshots/manual.md/12-checkup.jpg" alt="The checkup window listing three steps: broken links, doubled bookmarks and never opened, each with an Open in Bookmarks button" width="760"></p>
<p align="center"><sub>The checkup lists the steps that have something to do.</sub></p>

<details>
<summary>📷 Screenshot: A certificate warning set to never</summary>

<p align="center"><img src="screenshots/manual.md/12-cert-never.jpg" alt="The field Certificate warning for jwt.io in a bookmark's Expectations part, set to Never warn, with a note that it applies to every bookmark on this host" width="860"></p>
<p align="center"><sub>A host can be left out of certificate warnings altogether.</sub></p>

</details>

<details>
<summary>📷 Screenshot: A domain date typed by hand</summary>

<p align="center"><img src="screenshots/manual.md/12-domain-date.jpg" alt="The Expectations part of a bookmark's Health tab with the field Registration of jwt.io expires on, filled with 14 March 2027, and a note that the registry does not publish this date" width="860"></p>
<p align="center"><sub>For a registry that publishes no date, you type it in yourself.</sub></p>

</details>

**Ignoring an error.** A bookmark that shows a failure you do not want to hear about (a status page that always answers 503, a page that keeps missing a keyword) can be told to stop reporting it. In its right-click menu, **Ignore this error** keeps it quiet for good and **Ignore this error for 30 days** for a month; **Report this error again** takes it back. The Health report in the Bookmarks view has the same two actions (`n` and `z`).

- An ignored error is gone from the tile, the search, the tab badge, the bell, the preview card and every count. The tile looks like a bookmark that is not checked.
- It sends no webhook, no push and no reminder either.
- There are two kinds: *broken* (the host does not answer, or answers with an error) and *content* (a missing keyword, an unexpected status code). They are separate on purpose. Ignoring a failing keyword does not hide a real outage, and ignoring an outage does not hide a failing keyword.
- A recovery is never held back, but an outage that was never announced is not announced as over either.
- In the Bookmarks view the **Health** filter **Ignored** lists these bookmarks. Their panel shows a line for each ignore (*Ignoring "broken" · for good*) with **Report again**, and their state reads **Ignored**, not Healthy.

<details>
<summary>📷 Screenshot: an ignored error</summary>

<p align="center"><img src="screenshots/manual.md/12-ignored-error.jpg" alt="The Health tab of the GitLab bookmark panel, with the line Ignoring Broken, for good, and a Report again button beside it" width="340"></p>
<p align="center"><sub>A bookmark told to stop reporting an error says so, and <b>Report again</b> takes it back.</sub></p>

</details>

<a id="125-maintenance-windows"></a>

### 12.5 Maintenance windows

A window is a recurring period when downtime is expected: days, a start and an end. Set windows under **Monitoring → Schedules**. An end before the start runs past midnight. The times are in **your** time zone: the browser's zone is saved with the windows when you change them, so a window you set for 02:00 is 02:00 where you are, even when the container itself runs on UTC. Windows apply to every monitor. Quiet hours use the same clock.

<p align="center"><img src="screenshots/manual.md/12-maintenance.jpg" alt="The Maintenance windows panel: the days of the week, a window from 02:00 to 03:00 with room for a note, and Add window" width="860"></p>
<p align="center"><sub>A maintenance window every night from two to three.</sub></p>

Inside a window, checks still run and the heartbeat still records them, but a failure opens no incident, does not count against uptime or toward the failures an alert waits for, and sends no alert. A failure that continues after the window raises the alarm as usual.

<a id="quiet-hours"></a>

**Quiet hours.** Under **Monitoring → Schedules → Quiet hours**, **Hold notices during quiet hours** holds alerts from monitors, containers, Unraid and backups while a window is open. It uses the same editor as maintenance windows. When the hours end, one summary says what is still going on and what recovered by itself. Unlike a maintenance window the downtime still counts. **Always let through** lists the kinds that break the quiet: an expired certificate, a mass outage (several at once) and a failed backup by default, and a container that stops or restarts if you tick it. A line under the list says whether it is quiet now, until when, and how many notices are held. A pause set by hand from the phone's Status screen ([§23](#status-and-pause)) holds notices the same way, for 1 hour or until 07:00 tomorrow, and skips feed news pushes; the line then says when the pause ends, with a **Resume now** button. Outgoing webhooks ([§20.3](#203-webhooks)) are outside it and get every event. A muted bookmark or container never raises a notice, and a maintenance window drops it before the quiet hours would hold it.

<p align="center"><img src="screenshots/manual.md/12-quiet-hours.jpg" alt="The Quiet hours panel: Hold notices during quiet hours ticked, a window from 02:00 to 03:00 on every day, and Always let through with an expired certificate, a mass outage and a failed backup ticked" width="860"></p>
<p align="center"><sub>Quiet hours, and the kinds of notice that always get through.</sub></p>

<a id="reminders"></a>

**Reminders.** **Remind me about an outage that is still going** sends another message for a monitor or container that is still down: **Remind after** 15, 30 or 60 minutes, or 2 or 4 hours, **At most** 1, 2, 3 or 5 times. Not during quiet hours; the summary that ends them says what is still down.

<a id="uptime-badges"></a>

**Uptime badges.** **Serve uptime badges** (off by default) lets `/badge/uptime.svg?url=<address>&days=7` (or `30`) return a small SVG for a README or a forum post: the uptime percentage, green from 99.9 %, amber from 99 %, red below. It answers for monitored addresses only; any other address reads *no data*, so the badge never tells whether an address is known. Anyone who knows a monitored address can read its badge, which is why it is off until you switch it on. A monitored bookmark's **Health** tab in the Bookmarks view has an **Uptime badge** section with a preview, a choice of 7 or 30 days and two buttons, **Copy Markdown** and **Copy HTML**, that put the snippet for your server on the clipboard. While badges are off the section says so and has a button to the switch.

<a id="126-keeping-a-copy-of-a-page"></a>

### 12.6 Keeping a copy of a page

Set up under **Data & backups → Sources**.

- **Web Archive**: **Archive new bookmarks** asks the Internet Archive to keep a copy the day you save a link. An archive.org key pair ([archive.org/account/s3.php](https://archive.org/account/s3.php)) raises the daily allowance; **Save a copy…** tests it. The panel says what became of a capture.
- **Local copies**: saves a whole page (text, styling, images) as one file in your data directory, using [monolith](https://github.com/Y2Z/monolith), which the container includes. Pages up to 52 MB. For a page that is not a bookmark, paste its address in **Page to save** and press **Save a copy…**. **Bookmarks → Local copies** lists copies per bookmark, says why a copy failed or saved an empty page, and can remove them all (it says how much space that frees).
- **archive.today**: a second archive that keeps what it captured.

On a bookmark's Health tab, **Find in Web Archive** reads the archive's index for the last capture that was a real page.

<a id="127-the-status-page"></a>

### 12.7 The status page

The status page is one page behind a secret link, for your household and friends. It shows which services work, since when one is down, planned maintenance, and 30 days of history. There are no accounts and nothing to change: visitors only read. You choose the groups and the names they see. Light or dark and the language follow the visitor's device. Set it up under **Config → Status page**.

**What a visitor sees.** Your title and notice, one line for the whole page (*All services are working*, or how many have a problem), then your groups. Per service: its public name, its state (Operational, Degraded, Down, Maintenance or Unknown), *Down since 14:03* while it is down, a bar for each of the last 30 days with the uptime percentage, and planned maintenance for the groups you linked. A link to the service and its response time show only when you switch them on. A service can also list network checks of its bookmark ([§11.14](#1114-the-tests-tab-network-checks)): they are ticked per service and count like monitors (the worst one decides, a certificate close to expiry reads as degraded), and visitors see only the service name, a state and the bars, never the host, port, path or error text. A check that is off or deleted, and every check while Network checks are off, drops off the page. A service with no check for a while reads *Unknown* with the time of its last check. The page refreshes itself every minute.

**What a visitor never sees.** Error details, container images, bookmark ids, internal addresses (unless **Link** is on for that service), or anything else of your dashboard. The page loads none of the dashboard's files.

**Setting it up.**

<p align="center"><img src="screenshots/manual.md/23-assistant-settings.jpg" alt="Config, AI Assistant: the panels Turn it on, Provider with Claude and a saved key, Conversations and What it can see and do" width="560"></p>
<p align="center"><sub>Config → AI Assistant.</sub></p>

1. Under **Link and access**, tick **Turn the status page on**. The link appears with **Copy**, **Open** and a QR code to scan with a phone.
2. Under **Top of the page**, give it a **Title** and, if you like, a **Notice** shown under it.
3. Under **Groups and services**, **+ Add group**, then **+ Add service** in each group. The picker lists monitored bookmarks and containers; a bookmark without monitoring has no history to show, so it is not listed. A bookmark linked to a container (the same pairing as in the Containers view, [§15](#15-containers)) is offered as one service, and the worse of the two counts. The pairing is fixed when you add it. Give each service a **Public name**, and tick **Link** and **Speed** where you want them.
4. Under **Maintenance shown on the page**, tick the groups each maintenance window belongs to. The windows themselves are set in **Monitoring → Schedules** ([§12.5](#125-maintenance-windows)). A linked group shows *Planned maintenance* ahead of time and blue instead of red during it. Alerts are not affected.

Everything saves as you go.

**Who can open it.** Anyone with the link. **New link…** makes a fresh one and the old link stops working at once. Use it when the link went further than you meant. **Only from the home network** refuses visitors from outside your own network. A wrong, old or stopped link gets a plain *not found*. A backup keeps the page's layout but never its link, so after a restore the old link is gone: open **Config → Status page** and it makes a new one. Share that.

**Badges.** The page is also a small picture to put in a README, a wiki or another dashboard. Add `/badge.svg` to the page's link for the whole page, and `?service=` with a public name for one service:

```
https://your-server/s/<link>/badge.svg                   status | up 99.9%
https://your-server/s/<link>/badge.svg?service=Jellyfin  Jellyfin | up 100%
```

A badge says what the page says and no more: the public name (or *Service* where the page shows no name), the state, and while the service is up its 30-day uptime, never rounded up. The whole-page badge takes your title as its label, the worst state of all services, and the average of their uptimes. The name is matched without regard to capitals; with two services of the same name the first one on the page counts. It follows the page's rules: with the page off, a wrong or old link, a service the page leaves out, or **Only from the home network** and a visitor from outside, it is the same *not found*. A badge may be cached for a minute, as long as the page takes to refresh; with **Only from the home network** only by the visitor's own browser. Its words are English, like other badges.

**Sharing it over the internet.** nextDash has no login, so let your reverse proxy pass only `/s/` and `/static/status/`, never the whole app, and name the proxy in `NEXTDASH_TRUSTED_PROXIES`. The examples and the rest are in [§24.10](#2410-sharing-the-status-page-over-the-internet).

<sub>[↑ Contents](#table-of-contents)</sub>

---

<a id="128-the-timeline"></a>

### 12.8 The timeline

**Config → Timeline** lists what happened to your services in one stream, newest first and grouped by day: container events, updates and rollbacks, outages of monitors and network checks, Glances incidents and Unraid alerts.

An outage is the headline of its row, and the row shows what came shortly before it: *Sonarr down 03:02, 1 min after auto-update 4.0.9 → 4.0.10*. nextDash looks for the likely cause in the 15 minutes before the outage and takes the first match from this list:

1. an update of the same container;
2. a crash or an unhealthy stretch of the linked container;
3. a Glances incident on the same machine;
4. an Unraid alert on the same machine.

The last two read *Possible cause*, and only when that machine is the Docker host. A row with none says *No cause found*. A restart loop and a flapping monitor are one row each, and the stop and start that an update causes never count as an outage.

- Each source has its own colour and icon. A day has a heading with its number of events and outages, and a strip of 24 hours with a tick for each event. An outage and its cause are joined by a small chain: the cause, the minutes between, the outage. An outage that is the cause of another one on screen is ringed. The 30 day view is more compact.
- **Sources**, **Show** (*All*, *Only outages*, *With a cause*) and **Period** (24 hours, 7 days or 30 days) narrow the list. Your choice is kept.
- **Open** on a row goes to its Service overview ([§15.13](#1513-the-service-overview)), to Glances or to Unraid.
- A source that cannot reach as far back as the period says so (*recorded since …*). The raw checks of a network check go back about three days.
- Updates remember who started them: automatic, from the panel, or from a compose file. An older entry reads plain *updated*.
- The Unraid watcher writes what it finds (array stopped, disk errors, parity errors, alerts) to `unraid-events.json`: thirty days, at most 500 entries. It does this even when its alert switch is off, and the file is part of a backup.

<details>
<summary>📷 Screenshot: Config → Timeline</summary>

<p align="center"><img src="screenshots/manual.md/18-timeline.jpg" alt="Config, Timeline: the filters for sources, what to show and the period, and a stream grouped by day, each day with a strip of 24 hours and a tick for every event, where Sonarr down for 14 minutes is joined by a small chain to the automatic update to 4.0.10 that came one minute before it" width="860"></p>
<p align="center"><sub>An outage with its likely cause: the update that came a minute before it.</sub></p>

</details>

<a id="13-inbox"></a>

## 13. 📥 Inbox

> [!NOTE]
> **In short:** the inbox holds links you saved but have not filed. Triage them one key at a time, or keep them in Unsorted until they earn a category.

The inbox holds links you want to keep before you decide where they go. Items live in `data/inbox.json`. A new install starts with three example links in it (Healthchecks, Immich and the Twelve-Factor App), none of them on the starter page. The number on the **Inbox** button leaves them out: it counts what you saved yourself. *Start with an empty page* in the Quick start guide removes the ones you have not touched; *Reset all data* puts them back.

A link comes in from several places and leaves in one of three ways:

```mermaid
flowchart LR
    X[Extension · share · paste · bookmarklet] --> I[Inbox]
    I -->|promote| K[Category on a page]
    I -->|keep for later| U[Unsorted]
    U -->|promote| K
    I -->|delete, undo in the toast| D[Gone from the inbox]
```

<p align="center"><img src="screenshots/manual.md/13-inbox-flow.svg" alt="Six ways in on the left, paste, the browser extension, the share sheet or bookmarklet or add address, the API, app discovery and an import into the inbox, all lead to the inbox, which waits with no limit in data/inbox.json. Triage takes one link at a time to one of three exits: Promote with p to a category on a page, Keep with Shift and K to Bookmarks, Unsorted, or Delete with d, with undo in the toast. One link travels in and out" width="720"></p>
<p align="center"><sub>One link, six ways in, three ways out.</sub></p>

<a id="131-getting-links-in"></a>

### 13.1 Getting links in

- **Paste** a URL on the dashboard and choose **Save to Inbox**, or set **Always save to Inbox** under Config → Inbox → Collecting → Paste destination.
- **The extension**: **Save to Inbox** in its popup, the right-click entry, or `Ctrl/Cmd + Shift + U`.
- **The share sheet, the bookmarklet and `/add`**: see [§22](#22-browser-extension-and-capture).
- **The API**: `POST /api/inbox`.
- **App discovery**: with **Propose in the Inbox** under Config → Containers → View → New apps, a new container with a web page arrives here instead of on the dashboard: its name, a *found on this server* pill and its kind, with **Promote** (fills in the bookmark form) and **Ignore** (never proposed again) ([§15.10](#1510-apps-it-finds-on-its-own)).
- **An import**: Config → Data & backups asks where an import goes; **Into the inbox first** sends it here, folders as tags ([§20.1](#201-backups-data)).

A URL already in the inbox is not added again: a toast says *Already in Inbox* and the view jumps to it.

The inbox has no limit. It keeps every link until you deal with it, nothing is dropped to make room, and an import adds every link that is not there yet.

<a id="132-the-view"></a>

### 13.2 The view

Open it with **`Shift + I`**, the inbox icon or `:inbox`. The icon's tooltip says how many links are kept Unsorted.

<p align="center">
  <img src="screenshots/manual.md/13-inbox.jpg" alt="The inbox view: new links grouped by day on the left, and the side panel of the selected link on the right with its note and tags" width="860">
</p>
<p align="center"><sub>The inbox: links you have not filed yet, with the selected link's details on the right.</sub></p>

- **A rail of filters** on the left, each with its count: **All**, **Unread**, **Snoozed** and **With note** (Unread only when it differs from All, that is when some links are read; Snoozed and With note only when they hold something). It can fold behind a **Filters** button (Config → Inbox → Panel & clicks). *This week* is a readout above them.
- **Narrowing**: by site, by tag (click a tag chip) and by search. Every count follows what is shown, and *Mark all read* becomes *Mark shown read*.
- **Sort**: newest first (default), oldest first, title or site. The column headings sort too: **Title** and **Site** A to Z, a second click Z to A; **Added** switches between newest and oldest first. Under Snoozed, which keeps its wake order, the headings do not sort.
- **Rows** are one line each and follow the app-wide density; the header stays in place. There are no tabs: a kept link goes straight to Bookmarks → Unsorted ([§13.5](#135-keeping-a-link-unsorted-and-promote)).
- **The side panel**, in the same style as the Bookmarks view's, shows the link in focus: Open, Promote, Keep, note, tags (suggested tag chips live in its Tags section), details and delete.
- **The address** keeps filter, sort, site, tag and search (`ib_filter`, `ib_sort`, `ib_dir`, `ib_domain`, `ib_tag`, `ib_q`); filter, sort and site also return next time.
- **A key legend** under the list shows the first six keys. **N more keys** opens the rest and **Fewer keys** closes them again; the choice is kept in this browser. The legend is for the mouse: the button is not a tab stop.
- The **ℹ** explains the inbox; a sentence under the toolbar explains the active filter.

<a id="133-acting-on-links"></a>

### 13.3 Acting on links

| Key | Action |
|---|---|
| `j` / `k` | Move |
| `g` / `Home` / `End` | First / last |
| `Enter` | Open the side panel |
| `o` / `Space` | Open the link |
| `p` | Promote to a bookmark |
| `n` | Note |
| `r` | Mark read |
| `m` | Keep: to Bookmarks → Unsorted (undo in the toast) |
| `z` | Snooze |
| `x` | Tick and move on |
| `Shift + ↑/↓`, `Ctrl/Cmd + A` | Extend / select all shown (again to untick) |
| `d` | Delete (undo in the toast) |
| `u` | Mark unread |
| `t` | Edit tags |
| `f` | Triage |
| `s` / `q` | Share / QR code |
| `y` | Copy the link to this item |
| `Ctrl/Cmd + Enter` / `Ctrl/Cmd + C` | Open in a new tab / copy the address |
| `Shift + H` | Show or hide the key legend under the list |
| `Esc` | Clear the selection, then back to the queue, then back to the bookmarks |

<p align="center"><img src="screenshots/manual.md/13-inbox-row.jpg" alt="The first inbox row, outlined, with its right-click menu: open in new tab, copy URL, copy name and URL, QR code, promote, keep, mark read, snooze, note, tags, copy link and delete" width="860"></p>
<p align="center"><sub>An inbox row carries no buttons of its own: its actions are in its right-click menu, and in its side panel.</sub></p>

- **Read**: a link is unread until opened or marked read. `u`, or the right-click menu, marks it unread again.
- **Snooze**: three hours, tomorrow, the weekend, next week, or a date (waking at 09:00). A snoozed link is left out of every count; a line under the list says how many are asleep. **Wake now** brings one back.
- **Notes and tags**: plain-text notes; tags from the capture show as chips in the side panel's Tags section, and can be edited from there or the right-click menu.
- **Promote**: opens the bookmark form filled in, with every page and category. The inbox entry goes when the bookmark is saved.
- **Keep**: takes a link out of the queue for good, with its note and tags, and puts it on Bookmarks → Unsorted. A toast says *"Kept — in Bookmarks → Unsorted"*, with **Undo**; the row flies toward the Bookmarks icon.
- **Several at once**: promote (to one page and category), keep, tags, open, copy links, mark read, snooze and delete, each with undo. **Select all** in the ⋯ menu ticks every link the filters leave, and reads **Deselect all** once they all are.
- **Mark all read** and **Clear read**: for the whole (shown) list. Clear read leaves snoozed links alone.
- **Stats**: how many links were added, promoted and deleted, and how long links wait.
- **Export and import**: CSV and JSON of what is shown; **Import** reads a JSON export back, skips links already there, and stops when the inbox is full rather than pushing older links out.

<a id="134-triage"></a>

### 13.4 Triage

**Triage** (the button, `f`, or `:inbox triage`) takes you through unread links one at a time, in the same shape as Work through ([§11.7](#117-work-through-and-the-header-band)).

**1. Choose a pile.** Triage counts unread links that are not snoozed. The fullest pile comes first:

| Pile | Holds |
|---|---|
| **Waiting longest** | Unread for over a week, oldest first |
| **New this week** | Saved in the last week, newest first |
| **With a note** | Links you left yourself a reason on |
| **This list, as filtered now** | Every unread link the list shows, in its order (always last) |

`↑`/`↓` choose, `Enter` starts, `Esc` leaves. Empty piles are left out; with nothing unread, triage says *Nothing to triage*.

**2. One link at a time.** The card shows the pile and your place in it (*Waiting longest · 1 of 3*), the link, its preview, and **Where it came from**: how it arrived (the browser extension, a paste, another app, an import, or by hand), how long ago, whether it was ever opened, and your note.

| Key | Action | What it does |
|---|---|---|
| `p` | **Promote to a page** | The main button. Opens the bookmark form to file it on a page; after the save, triage carries on at the next link |
| `m` | **Keep in Unsorted** | Makes it a bookmark in **Bookmarks → Unsorted** without a page ([§13.5](#135-keeping-a-link-unsorted-and-promote)) |
| `n` | **Note** | Adds or edits the note; the card stays |
| `d` / `Delete` | **Delete** | Removes it from the inbox |
| `z` | **Snooze** | Picks when it comes back; it leaves the pile until then |
| `r` | **Mark read** | Marks it read and moves on |
| `o` / `Enter` / `Space` | **Open** | Opens it in a new tab and marks it read |
| `j` / `k` | **Skip** / back | Next or previous card |
| `Esc` | | Back to the list |

**3. The end of a pile.** Triage counts what the run did (promoted, kept, deleted, snoozed, read) and offers the next pile that still has links, or **Back to the inbox**.

<details>
<summary>📷 Screenshot: a triage card</summary>

<p align="center"><img src="screenshots/manual.md/13-triage.jpg" alt="The triage card for one link: where it came from, a Promote to a page button, Keep in Unsorted, Edit note and Delete, and Snooze, Mark read and Skip" width="592"></p>

</details>

<a id="135-keeping-a-link-unsorted-and-promote"></a>

### 13.5 Keeping a link: Unsorted and Promote

There is no Kept tab any more. **Keep** (`m`, the row button, or the right-click menu) takes a link straight to a hidden page called **Unsorted**, in the Bookmarks view. There is no second inbox list. **`Shift + U`** or the address `#unsorted` opens the Bookmarks view there directly.

An Unsorted bookmark stays off the dashboard, the tag cloud, smart collections and the health summary. It is promoted onto a real page from its **side panel** (a primary **Promote** button) or its **row menu**, in the Bookmarks view. This opens the same bookmark form Inbox's Promote uses, titled **Promote bookmark**, opening on the last page of the dashboard. Search still reaches Unsorted bookmarks while **Search unsorted bookmarks** (Behavior → Keyboard & search) is on, and the **Unsorted widget** shows them on a dashboard page, newest first, at random or by tag; its overflow row reads **Open Unsorted**. See [§11.11](#1111-unsorted-and-promote) for the full picture from the Bookmarks view's side.

<a id="136-settings"></a>

### 13.6 Settings

Inbox settings moved to their own config section, **Config → Inbox** ([§18.6](#186-config-inbox)): showing it in the header, quick-adding a pasted URL, keeping links without filing them, filing a kept link where its neighbours already are, the paste destination, and removing an inbox entry once it is promoted.

**Tour**, above the list, plays a four-step tour: the waiting room the inbox is, reading, snoozing and noting a link, the three ways a link leaves (promote, keep, delete) and where a kept link goes (Bookmarks → Unsorted), and triage with its keys. So does Behavior → Privacy & sync → Onboarding.

<sub>[↑ Contents](#table-of-contents)</sub>

---

<a id="14-watch-feeds"></a>

## 14. 📰 Watch feeds

> [!NOTE]
> **In short:** a bookmark with news gets a stripe and a badge, the preview card leads with the headline, and `Shift + W` opens one paper for everything you follow. Follow a site from its right-click menu; nothing is followed until you ask.

**Watch feeds** follows the RSS or Atom feeds of sites you choose and tells you when they publish something. Nothing is followed until you ask.

<a id="141-following-a-site"></a>

### 14.1 Following a site

- **Start.** Right-click a bookmark → **Watch this feed…**, or use the same button in the bookmark editor. nextDash lists the feeds the page advertises (and tries the usual addresses when the page says nothing, as it does behind a cookie wall); tick one or more, or paste an address. Choose how often to check: 30 minutes, 1, 2, 4, 6, 12 or 24 hours. **Also check that this page is reachable (Periodic)** is ticked by default while the bookmark's checking is off. Up to 100 feeds can be watched. When you add a feed, nextDash reads it once and takes the ten newest posts as unread news, then opens the popover on the bookmark's row with them ([§14.2](#142-what-you-see)), on a computer and on a phone; when the bookmark is not on the page in view, nothing opens. The row wears a ring in the accent colour while the popover is open, and a pointer runs from the popover to the row; closing it folds it back into the bookmark. A feed you edit or retry stays silent about what is old, so it shows news only when the site publishes something new. A script or the MCP tools that save a feed without asking for this (`seed` left out) get the plain baseline: what is there counts as seen.
- **The window's buttons.** **Stop watching** (when the feed is watched) stands on the left; **Save**, in the accent colour, and **Cancel**, in the warning colour, stand together on the right. Saving leaves the dashboard where it was scrolled. The empty Watch feeds section explains how to start.
- **Keys.** `Shift + W` opens the news; `w` watches the feed of the bookmark in hand (or changes or stops it).

<a id="142-what-you-see"></a>

### 14.2 What you see

- **News.** The **Watch feeds news** widget ([§16.1](#161-the-kinds)) lists the sites with news on the dashboard. A bookmark with news gets a badge with a halo (from ten items on it reads *9+*) that stays, and stays clickable, until you have read the news; for the first hour after the news arrives (**Config → Watch feeds → Settings**) the row also gets a pulse, a stripe, a bold name and the newest headline; a feed icon marks watched bookmarks (**Settings → Show a feed icon on watched bookmarks**, on). One row in the notifications bell ([§4](#the-notifications-bell)) covers all sites and is updated in place as more arrives, the browser tab shows a count, and **Notify when a watched feed has news** (Config → Watch feeds → Settings, on by default) sends a notification. Hovering shows the preview card that leads with the news (**Open reader**, **Open page** and a pager for up to ten items, [§4](#the-link-preview-card)). Clicking a row with news opens a popover with six headlines, a **Reader** button and an open-site button; "+n more" expands it in place up to 10. On a phone there is no hover: a tap shows the headlines first (five), **Reader** opens the news window, and the bar on top goes to the site. **More → Quick settings → Watch feeds** hides all of this on one phone ([§23](#23-phones-tablets-and-the-installed-app)).

<p align="center"><img src="screenshots/manual.md/12-watch-feeds-flow.svg" alt="A site feed is read by the nextDash server on the interval you chose, from 30 minutes to 24 hours. What it finds appears in three places: a row on the dashboard with a stripe, a bold name and a badge; the preview card on hover, with Open reader and Open page; and the news window opened with Shift and N, which comes in three layouts. Small dots travel from the feed to the server and on to the three places, which light up when the news arrives" width="720"></p>
<p align="center"><sub>From feed to screen: nextDash reads, and the news shows on the row, in the preview card and in the news window.</sub></p>

**Clicking a row with news.** A click, or a tap on a phone, does not open the site: it opens a popover under the row with the newest headlines, each with its picture, its site and how long ago it came. The bar on top, with the site's name and its count, goes to the site. **Reader** opens the news window on this site alone, and the cross closes the popover. A click on a headline opens that article. Six headlines show; **+n more** unfolds the rest in the same popover, up to ten. A phone has the same **Reader** button.

<p align="center"><img src="screenshots/manual.md/12-watch-feeds-popover.jpg" alt="The popover of a watched bookmark on a computer: the site name Northside Gazette, 3 new, a Reader button and a cross, then three headlines each with a small picture, the site and its age (22 min ago, 3 h ago, 7 h ago), above the row with its purple count 3" width="400"> <img src="screenshots/manual.md/12-watch-feeds-popover-phone.jpg" alt="The same popover on a phone: the row Northside Gazette with its count 3 above a panel with the bar Northside Gazette, 3 new, a Reader button and a cross, then the same three headlines with their pictures" width="300"></p>
<p align="center"><sub>The headlines under a row with news: on a computer (left) and on a phone (right).</sub></p>

<a id="143-the-news-window"></a>

### 14.3 The news window

- **The news window** (`Shift + W`, or the news button on a computer) is one paper for everything you watch, with read and unread per item. The news button shows only while at least one feed is followed, not paused and not given up on. Closing the window on an article and pressing the button again returns to that article, if it is still in the paper; the button starts at the front page otherwise, and so do a push notification and the bell row. Choose how it looks under **Bookmarks → Watch feeds → Show news as**, or with the buttons in its header: one column (one article per screen, the new ones first, and the feeds' earlier entries one by one when nothing is new), two columns or a newspaper front page. `j` and `k` move through the news, **Index** goes back to the front page and `Esc` closes the window at once. It follows the theme and its material; only the Newspaper view keeps its own paper look.

<p align="center"><img src="screenshots/manual.md/12-watch-feeds-news.jpg" alt="The news window in its one-article view: the site name and 1 of 10 in the header with the three layout buttons, a picture, the headline and its lead, and the buttons previous, next, Mark read and Open page with the keys j, k and Esc" width="440"></p>
<p align="center"><sub>The news window, one article per screen.</sub></p>

<p align="center"><img src="screenshots/manual.md/12-watch-feeds-news-columns.jpg" alt="The news window in two columns: the news grouped by site, each item a card with a small picture, its headline, the site and age and a short lead, with a dot on the unread ones, and Mark site read and Mark all read buttons" width="620"></p>
<p align="center"><sub>Two columns: the news per site, with a dot on what is unread.</sub></p>

<p align="center"><img src="screenshots/manual.md/12-watch-feeds-paper.jpg" alt="The Newspaper view of the news window on a cream page with a dateline: a serif headline per item with a small picture and a lead, grouped by site with unread counts" width="620"></p>
<p align="center"><sub>The Newspaper view keeps its own paper look whatever the theme.</sub></p>

<a id="144-managing-it"></a>

### 14.4 Managing it

- **Manage in one place.** **Config → Watch feeds** has two tabs, like the other sections. **Feeds** lists every watched feed with its newest item in a table like Structure's, with a column head (*Feed*, *Status*, *Checked*, *Check every*) and one row per feed; per feed you can **mute** it, **pause** it or set a **word filter**. **Settings** holds how long the news stays open, how it is shown, the feed icon, the statistics and the notifications (see **What the settings do** below). **Stats → Watch feeds** shows the numbers, with a period switch. Nothing is sent to anyone: nextDash only reads the feeds.

<p align="center"><img src="screenshots/manual.md/12-watch-feeds-config.jpg" alt="Config, Watch feeds: six watched feeds with their newest count, when they were checked, the interval and a Mute button; one feed shows Paused, one Muted and one a word filter, and above the list Open the paper, Check all now and Watch more" width="720"></p>
<p align="center"><sub>Config → Watch feeds: every feed with its news, interval, mute, pause and word filter.</sub></p>

<p align="center"><img src="screenshots/manual.md/12-watch-feeds-title-cleanup.jpg" alt="The settings of one watched feed on Config, Watch feeds: its address, interval, Mute, the two word filters, then Title: remove or find with a suggested pattern, Replace with, the first title before and after, and Save" width="860"></p>
<p align="center"><sub>A feed's settings: the title cleanup with a suggested pattern.</sub></p>

<p align="center"><img src="screenshots/manual.md/12-watch-feeds-stats.jpg" alt="Stats, Watch feeds tab: tiles for feeds watched, items this week, read share, unread now, errors and busiest feed, a bar chart of items per day with a period switch, health this week, a table per feed and a heat map of when a site publishes" width="640"></p>
<p align="center"><sub>Stats → Watch feeds: what the feeds publish, what you read and how their checks go.</sub></p>

- **Clean up titles.** In a feed's detail on **Config → Watch feeds → Feeds**, **Title: remove or find** and **Replace with** work as in the RSS widget ([§16.2](#162-adding-and-arranging)): a pattern cut out of every title, with **Suggest** and a before and after, and its own **Save**. The list, the news window, the bell and the push and webhook notices show the cleaned titles; the stored items keep the feed's own, and a word filter still matches the original title. A pattern that does not compile is refused.
- **What the settings do.** On **Config → Watch feeds → Settings**:
  - **Keep the news modal open for**: 15 minutes, 30 (the default), 1 hour or 2 hours; see **When it goes away** below.
  - **Count news as unread for**: 4 hours, 8 hours, 1 day (the default), 2, 3, 7, 14 or 30 days; see **When it goes away** below.
  - **Show news as**: *Newspaper*, *Two columns* or *One column*.
  - **Open the news when I come back to the tab** (off): when you return to the tab and a feed that is not muted has unread news, the news opens by itself, once per return. Never on a phone or tablet.
  - **Show a feed icon on watched bookmarks** (on).
  - **Keep statistics about watched feeds** (on): counts what the feeds publish, what you read and how their checks go, for Stats → Watch feeds. Only numbers are kept, never titles or text. **Keep daily numbers for** takes 30 days, 90 days (the default) or 1 year; older days are added up per week and kept for two years, and a feed you stopped watching is forgotten 90 days after it stops. **Reset feed statistics → Reset** forgets every counted number, after asking; counting starts again from now.
  - **Notify when a watched feed has news** (on) and **Also send news to the alert channel (ntfy, Gotify, Discord…)** (off). The second sends the same news through the service set under Downtime alerts ([§12.4](#124-alerts)).
  - **Mute** on a feed (**Bell and push** in its detail, or the **Mute** button on its row): a muted feed still counts and shows in the news window, but never lights the bell, sends the push or the alert channel message, and never opens the news on return.
- **When it goes away.** Opening the bookmark (or an article's headline) clears its count. The purple mark and the window close by themselves after 15, 30 (default), 60 or 120 minutes, counted from when the tab is in view; the news itself stays until you open the bookmark or until it is older than **Count news as unread for**: older news that nobody opened stops counting in the purple count, the preview card and the bell, and the news window shows it dimmed, as read, until newer news pushes it out (each feed keeps its ten newest). `status:watched` and `status:unwatched` search for followed bookmarks.
- **What it keeps.** The ten newest new items of each feed, with their text and picture, and 50 recent entries as short copies without pictures; the ids of the last 75 entries are remembered so nothing counts as new twice. A feed that fails five times in a row is paused and tried again once a day. **Check watched feeds now** polls them all at once.

<a id="15-containers"></a>

## 15. 🐳 Containers

> [!NOTE]
> **In short:** the Containers view shows the Docker containers on this machine, with logs, updates and disk use. Looking needs the Docker socket; acting needs `NEXTDASH_DOCKER_CONTROL=1`, and a write token as well if you set one.

The **Containers view** shows the Docker containers on the machine nextDash runs on, over the same connection the Containers widget and system widgets use. It needs the Docker socket ([§15.6](#156-what-it-needs)). When a Glances host runs on the same machine, the two views link to each other and the view can read CPU, memory and network from Glances instead of from Docker ([§16A.6](#16a6-the-docker-host)).

> [!IMPORTANT]
> It needs setting up first: the Docker socket, `NEXTDASH_DOCKER_CONTROL=1` for actions, a write token, and on some hosts `NEXTDASH_RUN_AS_ROOT=1`. See [§15.6](#156-what-it-needs).

<a id="151-opening-it"></a>

### 15.1 Opening it

Open it with **`Shift + C`**, the Containers icon in the header, `:docker`, or `/#docker`. Search also finds containers by name, and the **Containers** widget's tile opens the view. Two tabs sit above the list: **Containers** and **Disk** ([§15.7](#157-disk)). The **ℹ** beside **Tour** in the header gives a five-part reference: the list, acting on containers, the side panel, updates and Disk. **Tour** plays a seven-step walkthrough with moving drawings, one of them on other Docker hosts ([§15.11](#1511-other-docker-hosts)) ([§18](#view-tours)).

<a id="152-the-list"></a>

### 15.2 The list

| Filter | Shows |
|---|---|
| **All** | Every container |
| **Running** | Containers that are up |
| **Stopped** | Containers that are down or paused |
| **Updates** | Containers with a newer image waiting |

<p align="center">
  <img src="screenshots/manual.md/14-containers.jpg" alt="The Containers view: a list of seven containers with status, CPU, RAM, size, web UI and ports, and a filter rail on the left" width="860">
</p>
<p align="center"><sub>The Containers view: every container with its status, load, size and links.</sub></p>

**Group by status** folds the list under Updates, Running, Paused and Stopped, each band with its count (*Updates · 9*); **by network** under the network each container runs in (its network mode, else the first network it joined); **by image** under its image, whatever the tag; **group by project** folds it under each compose project, and a project's row has **Start**, **Stop** and **Restart** for the whole stack, and **Update (n)** for the *n* containers in it with an update waiting (not a skipped or held version, not an image no check has looked at). Stop and Update ask first, naming the containers, and they go one at a time.

Each row shows the container's app icon, its name, image, status, **CPU** and **RAM**, its **Size** (what the container wrote, with the size including its image on hover), a link to its web UI and its ports. The icon comes from the app icon sets, matched by the image and the name ([§20.4](#204-icons-previews)); a container the sets do not know (or an icon that fails to load) shows its first letter, and nextDash's own container shows the nextDash logo. A container with an update waiting has an orange **↑** in front of its name. Name and image stay on one line, cut short with the whole text on hover, and the image drops its registry host and a `:latest` tag (`lscr.io/linuxserver/sonarr:latest` reads `linuxserver/sonarr`). The first three published ports show in the row; more go behind **+N**, which opens a list of all of them with the port inside the container and tcp or udp. A port published for both counts once in the row. Sizes are measured in the background every half hour (the Docker daemon takes a while to work them out) and when Disk is refreshed; a container not measured yet shows —. CPU and RAM are the last reading, taken every 30 seconds; they are there while **Config → Containers → Keep the last hour of CPU and memory** is on. On a narrower screen the Image column goes first (below 1100 pixels), then CPU, RAM and Size (below 900). Click **Name**, **Status**, **CPU**, **RAM**, **Size** or **Restarts** to sort, and again to turn the order round; the sort menu also offers uptime, CPU, memory, size and restarts, highest first. A container without a figure (stopped, or not measured yet) goes last either way.

When **Config → Glances** says the Glances host is this machine, and **Use Glances for the CPU, memory and network in the Containers view** is on (it is by default), CPU, RAM and network come from Glances instead, in one request; containers Glances does not know are still read from Docker.

<p align="center"><img src="screenshots/manual.md/14-container-row.jpg" alt="One row of the Containers view: an orange update arrow, the icon and the name sonarr, its image, Up 6 days (healthy), CPU, RAM, size and its port links" width="860"></p>
<p align="center"><sub>A container row; the orange ↑ says an update is waiting.</sub></p>

**Columns** in the toolbar ticks which columns show: Image, Status, CPU, RAM, Size, **Restarts** (off at first: how often the container started again in the last 24 hours, from its timeline), Web UI and Ports. Name always shows. The choice is kept in this browser; **Reset columns** puts them back. CPU and RAM show only while the stats history is on, ticked or not, and only once a container has a reading; with none running they stay away instead of showing a dash on every row.

**Row colours.** The coloured edge of a row is red only when something is wrong: a container that exited with a code other than 0, is dead or restarting, or reports unhealthy. A container that finished its job or was stopped on purpose is grey, so a few idle ones no longer drown the one that failed. A port link or web UI link on a container that is not running is greyed and out of the tab order, with *Not running* in its tooltip; the row itself still opens the side panel.

The web UI link is the address you set in the side panel's **Custom** section, else the one the container's own labels offer (Unraid's template), else its first published TCP port. A local address shows as its port (`:8123`), another as its host. A port link goes to the host you opened nextDash on unless **Config → Containers → Docker host address** names the server (its LAN address or name only, without `http://` or a port, for example `192.168.1.10` or `tower.local`), so port 8080 opens `http://192.168.1.10:8080`. A line under the field checks what you type and cuts a full `http://…:8080` down to its host when it is saved; opened through a domain (a reverse proxy), that is rarely right. While the address is empty the view says where port links point, above the list, with a button to that setting and one to dismiss the note; an address of your own has a dot in front of it, and a long one is cut short, with the whole address on hover.

**The web UI's bookmark.** When a bookmark is saved for a container's web UI, a small bookmark mark follows the link, in the colour its checks give it: green when they pass, red when it is broken or a monitor finds it down, an outline when nothing checks it. Hover says which bookmark and how it was found; a click opens it in the Bookmarks view, its row in view and in focus, its side panel on Details. nextDash finds it in this order and stops at the first step that finds exactly one address; two at one step is no guess at all:

1. the one you chose in the side panel's **Bookmark** section ([§15.3](#153-the-side-panel)), or none if you chose *No bookmark*;
2. a bookmark on the same port of this server (the Docker host address, the address you opened nextDash on, or the container's own LAN address);
3. a bookmark whose subdomain is the container's name (`sonarr.example.com`, as a reverse proxy gives);
4. a bookmark titled after the container.

The bookmark's own side panel says it back: **Details → Address → Runs in** names the container, a link to its side panel.

<p align="center"><img src="screenshots/manual.md/14-container-match.svg" alt="A container such as sonarr is matched to a bookmark in four steps, tried in order, stopping at the first step that finds exactly one: the bookmark chosen in its side panel, a bookmark on the same port of this server, a bookmark whose subdomain is the container's name, and a bookmark titled after the container. The link shows on the container row as a bookmark mark in green, red or outline, and on the bookmark as a cube in the container's state with Details, Address, Runs in. The steps appear one after the other" width="720"></p>
<p align="center"><sub>How a container finds its bookmark, and where the link shows.</sub></p>

**Selecting several.** Tick containers with the box in front of the name, `x` or `Space`; `Shift`-click a box, `Shift + X` or `Shift + ↑/↓` ticks a run, and `Ctrl/Cmd + A` ticks everything the filter shows (again to clear). A bar above the list then offers **Start**, **Stop**, **Restart**, **Update**, **Remove**, **Mute notifications** and **Update automatically** ([§15.5](#155-actions-and-updates)) for the lot, one container at a time with a count, and ends with one notice such as *3 restarted, 1 failed*, naming each one that failed and why. **Update** takes only the ticked containers with an update on offer: the question names the ones it leaves out for having none, and with none on offer it says so and does nothing. Skipped and held ones are left out without a word. **Remove** asks once, naming the ones that still run, and stops those first; `⌫` or `Delete` with containers ticked does the same, and so does a right-click on one of the ticked rows, whose menu then offers the bar's actions for all of them. The container nextDash runs in is left out. Without actions switched on ([§15.6](#156-what-it-needs)) the bar offers only muting. **Clear selection** or `Esc` lets go. The header badge counts containers with an update waiting; a skipped or held update does not count.

<a id="153-the-side-panel"></a>

### 15.3 The side panel

<img src="screenshots/manual.md/14-side-panel.jpg" alt="A container's side panel on Overview, with the Overview, Resources, Logs and What's new tabs and the Details section open" width="384" align="right">

Selecting a container opens its side panel, with four tabs. Its head shows the container's web UI address under the name, tagged **Custom** when it is one you set; the tag opens the Custom section. A click beside the panel closes it, one on another row moves it there (**Config → Containers → Close on a click beside it**).

The **✎** on the icon in the panel's head chooses what the container shows: **Choose app icon…** opens the icon search, **Use letter** keeps the plain letter, and **Automatic** goes back to the icon the sets matched. The choice is kept per container name, so it survives an update. nextDash's own container has no pencil.

- **Overview**: an accordion of **Details**, **Health**, **Updates**, **Timeline**, **Network**, **Custom**, **Bookmark**, **Volumes** and **Environment**. **Health**, for a container with a healthcheck, shows its status, how many checks failed in a row, the check it runs, and the last five checks, each a mark and a time, a failed one with its exit code and output. **Volumes** lists each mount by where it appears in the container, with where it comes from under it and a tag for its kind (bind, volume) and for read-only. **Updates** is [§15.5](#155-actions-and-updates). **Timeline** is what happened to the container, newest first: starts and stops (by you or by nextDash), crashes with their exit code, out-of-memory kills, a run of crashes as one *Kept restarting* line, health changes, pauses, updates and rollbacks. nextDash writes these down from Docker's own events, whatever the notices are set to: a hundred per container, for thirty days, from the moment this version runs. **Details** also gives its size (written, and with its image) and says whether its notices are on, muted or off. **Custom** holds the container's **Web UI address**: an `http://` or `https://` address of your own, where `[IP]` stands for this server. Empty uses the container's default. The address is used everywhere the web UI opens: the list, the Container list widget and `:docker <name> open`. **Back to the default** removes it. **Bookmark** shows the bookmark of its web UI (name, address, what its checks say and how it was found), with **Open in Bookmarks**, and **Linked bookmark** to choose: *Automatic* (naming what it found), *No bookmark*, or any bookmark by hand.
- **Resources**: CPU, memory, size, **Network** (in and out) and **Disk I/O** (read and written), with four charts under them: CPU, memory, network and disk I/O over the last hour, with one cursor across the four, a tooltip, a drag to zoom (double-click or `0` back), and the arrow keys to walk the points with the value read out (`Shift` steps ten; `+` and `-` zoom in and out around the reading, `0` shows the whole hour). Network and disk are rates between two samples, so they show a dash until there are two. nextDash samples the running containers every 30 seconds and keeps the samples in memory, so a restart starts the charts again. **Config → Containers → Keep the last hour of CPU and memory** switches the sampling and the charts off.
- **From Glances**: for a container the linked Glances host knows: what Glances recorded about it, with **Open in Glances ↗**; the moments it restarted are marked on the Glances graphs ([§16A.6](#16a6-the-docker-host)).
- **Logs**: the last lines, with **Refresh** and **Open logs window** ([§15.8](#158-the-logs-window)).
- **What’s new**: the release notes behind an available update.

<details>
<summary>📷 Screenshot: a container's timeline: a failed health check, a crash and an update</summary>

<p align="center"><img src="screenshots/manual.md/14-container-timeline.jpg" alt="A container's side panel with the Timeline section open: it turned unhealthy twice and healthy again, crashed with an out-of-memory exit code and was updated, each with its date and time" width="384"></p>

</details>

<details>
<summary>📷 Screenshot: the Containers view with the side panel open, full page</summary>

<p align="center"><img src="screenshots/manual.md/14-side-panel-full.jpg" alt="The Containers view with one container chosen: the list on the left and its side panel on the right, on Overview with Details open and the other parts folded" width="860"></p>

</details>

<a id="154-keys"></a>

### 15.4 Keys

| Key | Action |
|---|---|
| `j` / `k`, `↑` / `↓` | Move through the containers |
| `x` / `Space` | Tick or untick the selected container |
| `Shift + X` / `Shift + ↑/↓` | Tick a run of containers |
| `Ctrl/Cmd + A` | Tick every container the filter shows; again to clear |
| `Enter` | Open the side panel |
| `/` | Search the containers |
| `s` | Start or stop the selected container |
| `r` | Restart it |
| `p` | Pause it |
| `u` | Update it |
| `d` / `⌫` / `Delete` | Remove it (asks first; a running one is stopped first); with containers ticked, the ticked ones |
| `l` | Open its logs window |
| `m` | Mute or unmute its notices |
| `w` / `y` | Open its web UI / copy its ID |
| `Ctrl/Cmd + C` | Copy its name |
| `[` / `]` | Switch between the list and Disk |
| `Shift + H` | Show or hide the key legend, as on the dashboard |
| `Esc` | Clear the ticks, then the selection, close the panel, then leave the view |

The legend below the list names them; **Config → Containers → The key legend** puts it above the list or hides it, and `Shift + H` switches it. Without actions switched on, the legend leaves out the keys that act on Docker.

<a id="155-actions-and-updates"></a>

### 15.5 Actions and updates

Starting, stopping, pausing, restarting, updating and removing a container are all behind **`NEXTDASH_DOCKER_CONTROL=1`**, on top of the write token if the install has one. Read-only access to the socket is not enough by itself. Update and remove always ask first; **Config → Containers → Safety** can add the same confirmation to stop and restart.

Image update checks run on request and on an interval (Config → Containers → Updates: off, 6, 12 or 24 hours), asking the image's registry whether a newer tag is available. An optional GitHub token (Config → Containers → Updates) raises the rate limit for images hosted there, for release notes and for nextDash's own release check. The container nextDash itself runs in refuses stop, pause, restart, remove and update.

The side panel's **Updates** part says where the image stands and keeps your say over it:

- **Skip this version**: the version on offer stops counting as an update: no badge, no count, and an update of a selection leaves it out. A newer version counts again. **Undo skip** takes it back.
- **Hold updates**: the image never counts as having one until you choose **Resume updates**; the row shows a quiet *held* label.
- **History**: what updates did, newest first, with the versions where the image names them.
- **Roll back to …**: while the image the last update replaced is still on the host, this puts the container back on it after asking: the old image gets its tag back and the container is recreated on it, without a download. The version it leaves is skipped, so it is not offered straight back. Pruning dangling images ([§15.7](#157-disk)) removes the images a rollback needs.

Updating by hand still works on a skipped or held image.

**While an update runs** the progress window lists each container with its steps (check, pull, compare, stop, rename, create, connect networks, start, remove the old one), ticked off as they happen, and a short log of the pull. A finished container folds up with *Done in 12 s* or *Already current*; one that failed stays open with the step that broke and the reason, and the window waits for **Close**.

**Update automatically** (a switch in the same part, or the selection bar for several) lets nextDash update the container on its own, in the nightly window set in **Config → Containers → Updates** (03:00 to 05:00 until you change it; a window past midnight, 22 to 4, works too). Inside it, every five minutes, a container with this switch on and an update waiting (as the last check found it; not skipped, not held, never nextDash's own) is updated as the Update button would, one at a time, and tried once per night for a given image. It is then watched for five minutes: if it stops, starts again on its own or turns unhealthy, it is rolled back to the image it had, started again, and that version is skipped. A stop or restart you make yourself during those five minutes is left alone. A container that was not running is updated and left stopped, without the watch. Each update, rollback or failure sends a notice ([§15.9](#159-notices)). It needs `NEXTDASH_DOCKER_CONTROL=1`, and the update check switched on, which is what finds a newer image.

The check for new images is off until you switch it on, because it asks the registries. After your third visit to the Containers view a toast points to it ([§4](#corner-cards)); **Config → Containers → Updates** has the same switch and the interval.

<details>
<summary>📷 Screenshot: the Containers view filtered on Updates, full page</summary>

<p align="center"><img src="screenshots/manual.md/14-updates.jpg" alt="The Containers view filtered on Updates: three containers with an update arrow, and Updates 3 in the rail and the summary" width="860"></p>

</details>

<a id="156-what-it-needs"></a>

### 15.6 What it needs

> [!IMPORTANT]
> **Nothing in this chapter works until the container can reach Docker.** Four settings decide what the view can do:
>
> | Setting | Needed for | Why |
> |---|---|---|
> | Mount `/var/run/docker.sock` and set `NEXTDASH_DOCKER_SOCKET=/var/run/docker.sock` | Seeing anything at all | nextDash talks to Docker through its socket. Without it the view shows a setup card and the Containers widget is hidden. `:ro` is enough to look. |
> | `NEXTDASH_DOCKER_CONTROL=1` | Start, stop, pause, restart, update, remove | Off by default, so a mounted socket only reads. |
> | `NEXTDASH_WRITE_TOKEN` | Keeping other sites and scripts out | Access to the socket is root on the host: `:ro` on the mount does not stop the Docker API from accepting writes. The token refuses requests that do not carry it, such as another website or a script that only knows the address. It is not a login: the dashboard gives it to every browser that opens the page. Keeping the actions yours also needs a gate in front: Tailscale, or a reverse proxy with authentication ([§24](#24-security-and-self-hosting)). |
> | `NEXTDASH_RUN_AS_ROOT=1` | Only when the socket belongs to gid 0 | See below. |

> [!WARNING]
> With `NEXTDASH_DOCKER_CONTROL=1`, anyone who can open the dashboard can stop, update or remove your containers, and access to the Docker socket is root on the host. Put nextDash behind a gate first ([§24](#24-security-and-self-hosting)).

**Why root is sometimes needed.** The container starts as root, fixes the ownership of `/app/data`, then drops to its own `nextdash` user. Before it does, it looks at the group that owns the socket and adds `nextdash` to it (the `docker` group, gid 281 on Unraid) so the unprivileged user can read the socket. When the socket is owned by root's own group (gid 0), as on Docker Desktop and some NAS systems, joining that group would amount to root anyway, so the entrypoint does not; the log then says `nextdash: /var/run/docker.sock is owned by gid 0; set NEXTDASH_RUN_AS_ROOT=1 to use it`, and Config → Containers shows **No access to the socket**. `NEXTDASH_RUN_AS_ROOT=1` keeps the whole app running as root. Set it only in that case.

**Docker Compose:**

```yaml
services:
  nextdash:
    volumes:
      - ./data:/app/data
      - /var/run/docker.sock:/var/run/docker.sock:ro
    environment:
      - NEXTDASH_DOCKER_SOCKET=/var/run/docker.sock
      - NEXTDASH_DOCKER_CONTROL=1
      - NEXTDASH_WRITE_TOKEN=change-me-to-a-long-random-string
      # - NEXTDASH_RUN_AS_ROOT=1        # only if the log says "owned by gid 0"
```

**Unraid** (Docker → nextDash → Edit):

| Config Type | Name | Container Path / Key | Host Path / Value |
|---|---|---|---|
| Path | Docker socket | `/var/run/docker.sock` | `/var/run/docker.sock` |
| Variable | Docker socket variable | `NEXTDASH_DOCKER_SOCKET` | `/var/run/docker.sock` |
| Variable | Write token | `NEXTDASH_WRITE_TOKEN` | a long random string |
| Variable | Docker actions | `NEXTDASH_DOCKER_CONTROL` | `1` (the template starts at `0`) |
| Variable | Run as root | `NEXTDASH_RUN_AS_ROOT` | leave at `0` |

All five are in the template. **Docker actions** starts at `0`, so the view only reads until you set it to `1`. Unraid's socket belongs to the `docker` group, so **Run as root** stays at `0` there.

**Synology and QNAP** use the same `/var/run/docker.sock` path. If the log names gid 0, add `NEXTDASH_RUN_AS_ROOT=1`.

**Podman.** Not tested: there is no Podman on the machines nextDash is built and tested on. Podman serves a Docker-compatible socket (`systemctl enable --now podman.socket`; rootful at `/run/podman/podman.sock`, rootless at `$XDG_RUNTIME_DIR/podman/podman.sock`). Mount it and point `NEXTDASH_DOCKER_SOCKET` at the path inside the container; `DOCKER_HOST` is not read. Comparing the calls nextDash makes with Podman's source for that API (not with a running Podman) gives this picture:

- **Expected to work:** the container list and details, start, stop, restart, pause, rename and remove, logs, resource figures, and the update check for images.
- **Known to differ:** health. Podman's list does not put *(healthy)* in a container's status text, which is where nextDash reads it, and its health event is named differently, so health badges in the list and health alerts stay empty. A removed container and an out-of-memory kill are reported under other names, so the view does not refresh by itself after a removal and *out of memory* is not shown. **Disk** is likely wrong: Podman names images and untagged images differently there, so images can all read as unused and dangling as none. There is no build cache.
- **Not verified, so try it on a container you can lose first:** updating, recreating and rolling back a container (they rebuild it from Podman's own description, networks included), and the Compose actions, which run the Docker Compose client against the socket and need the `com.docker.compose.*` labels Podman Compose may not set.
- A rootless socket usually shows up as owned by gid 0 inside the container: set `NEXTDASH_RUN_AS_ROOT=1`. With SELinux the mount may need `--security-opt label=disable`.

Keep `NEXTDASH_DOCKER_CONTROL` off until you have tried the actions you need.

**Checking it.** Config → Containers shows the connection as the server sees it: whether the socket answers, whether actions are on, whether a write token is set, and whether nextDash recognises the container it runs in. [§16.4](#164-system-widgets-and-what-they-need) covers the same socket for the Containers widget and the other system widgets.

<a id="157-disk"></a>

### 15.7 Disk

**Disk** (the tab beside Containers, `d`, or `/#docker/~disk`) shows what images, volumes and the build cache take up. Measuring is slow on a large host, so it happens when you open the tab and on **Refresh**; after that the rail shows **Disk used** and **Reclaimable**.

| Tile | Clears |
|---|---|
| **Unused images** | Every image no container uses. A container that needs one later downloads it again |
| **Dangling images** | Untagged images, among them the ones a rollback would go back to; the tile names those containers |
| **Build cache** | What `docker build` left behind |
| **Unused volumes** | Nothing in bulk: volumes hold data, so they go one at a time |
| **Stopped containers** | Every exited or created container, after naming them. Their volumes and images stay; hidden ones and nextDash's own are left |

Every clean-up asks first and says how much it frees. Below the tiles, the images and volumes are listed biggest first, with what uses them; an untagged image that is still a container's way back says *rollback for …*. An unused volume has **Remove…** on its row: type **delete** to go on. A volume a container holds (a stopped one included) cannot be removed.

**Bind mounts** lists the host folders containers mount, with which container mounts each where (`sonarr → /config`). On Unraid that is where container data lives (`/mnt/user/appdata/…`), so the Volumes list is mostly empty there, or holds anonymous volumes (long hex names) that containers left behind. A folder is not a volume: Docker neither measures nor removes it, so there is no **Remove…**. **Measure** counts one on request: a short-lived container (`alpine`, pulled the first time, a few MB) mounts the folder read-only with no network, runs `du`, and is removed. One folder at a time, up to five minutes; the size is kept, with when it was measured on hover, and the button becomes **Measure again**. Only a folder a container mounts can be measured. The Docker socket and host files such as `/etc/localtime` are left out. All of it needs `NEXTDASH_DOCKER_CONTROL=1`; without it, Disk shows the sizes only.

<details>
<summary>📷 Screenshot: the Disk tab</summary>

<p align="center"><img src="screenshots/manual.md/14-disk.jpg" alt="The Disk tab of the Containers view: tiles for unused images, dangling images, build cache, unused volumes and stopped containers, with the images, volumes and bind mounts below" width="860"></p>

</details>

<a id="158-the-logs-window"></a>

### 15.8 The logs window

**Show logs** in the row menu, `l` on the selected row, `:docker <name> logs`, or **Open logs window** in the side panel opens a window over most of the page (the whole screen on a phone) that follows the container's log as it is written.

- **Following**: scroll up and it pauses, counting what arrives meanwhile; **Jump to latest** catches up. `f` does the same.
- **Search** marks every match; `Enter` and `Shift + Enter` step through them. **Filter** keeps only the matching lines.
- **All / stdout / stderr**, how many lines to start with (100 to 1000), timestamps and wrapping are remembered in this browser. stderr lines are red.
- **Copy** takes the lines on screen; **Download** saves the loaded lines as a `.log` file.
- When the container stops the stream ends; **Resume** picks up after the last line.

`/` searches, `Esc` closes. Reading logs sits behind the write token, as the side panel's Logs does.

<details>
<summary>📷 Screenshot: the logs window</summary>

<p align="center"><img src="screenshots/manual.md/14-logs-window.jpg" alt="The logs window of a container with search, a stdout and stderr filter, timestamps, wrap, copy and download, and a warning line in red" width="860"></p>

</details>

<a id="159-notices"></a>

### 15.9 Notices

When a container **stops unexpectedly**, **keeps restarting** (three crashes in ten minutes) or **turns unhealthy**, nextDash sends a notice, and a second one when it recovers. A stop you or nextDash asked for is not a notice, and neither is a crash the restart policy fixes within 30 seconds. One notice per incident; four or more at once become one message.

They go where Health's downtime alerts go: the alert webhook under **Monitoring → Notifications → Downtime alerts** (with its presets), and browser notifications with **Notify when a container stops, keeps restarting or turns unhealthy** switched on. **Config → Containers → Notifications** switches them off. Mute a single container from its row menu, its side panel's ⋯ menu, or `m`; **Muted containers** lists them and says where notices go. Hidden containers and nextDash's own raise nothing.

**Running hot.** **Also when one uses too much CPU or memory** (on by default) sends a notice when a container stays above a line for a while (**CPU above** 90 % of every core, **Memory above** 90 % of its limit (the host's memory when it has none), **For at least** 10 minutes, each adjustable), and one when it is back under both. It reads the stats history, so it needs **Keep the last hour of CPU and memory** on. One notice per spell; the same mutes apply.

<p align="center"><img src="screenshots/manual.md/14-notice.jpg" alt="Config, Containers, Alerts: Notify about containers and Also when one uses too much CPU or memory ticked, with CPU above 90 %, Memory above 90 % and For at least 10 minutes" width="860"></p>
<p align="center"><sub>Config → Containers → Alerts: notices on, and the lines for running hot.</sub></p>

**Automatic updates** send a notice when one went through, when one was rolled back and why, and when one could not be done.

<a id="1510-apps-it-finds-on-its-own"></a>

### 15.10 Apps it finds on its own

With the Docker socket mounted, nextDash notices which containers are web apps and offers them as bookmarks. A container counts when it answers with a web page or a sign-in page, checked from where the server itself reaches. Its address comes from, in this order:

1. a `nextdash.url` label on the container;
2. a reverse-proxy label on the container (Traefik's `Host(…)` rule or a Caddy host);
3. a published port, on the **Docker host address** ([§18.7](#187-config-containers)); a port link follows the host you opened nextDash on.

Nothing outside nextDash is asked: only the Docker socket and its own checks, never a proxy's or another container's API. Databases, message brokers, socket proxies, updaters and nextDash itself are never proposed, and neither is a container that already has a bookmark, matched the same way the Containers view links one ([§15.2](#152-the-list)).

**The first time.** Once the Quick start guide, the tour and any card in the corner are out of the way, a card in the middle of the screen says how many apps are running here, grouped by kind (Media, Media management, Downloads, Monitoring, Network, Home, Documents & photos, Development, Tools), all ticked. **Add** puts the ticked ones on the page: one category per kind, at the top, each bookmark with its icon, a status check and a link to its container. While the page still holds the links nextDash starts with, **Replace the starter links on this page** clears them as well. A notice afterwards offers **Show**, **Undo** and **Done**. **Not now** adds nothing; the apps stay in the Containers view.

<p align="center"><img src="screenshots/manual.md/14-discovery-card.jpg" alt="The apps card in the middle of the screen: Found on this server, 4 apps are running here, with Plex under Media, Jellyseerr under Media management, Grafana under Monitoring and Home Assistant under Home, all ticked, and the buttons Add 4 apps and Not now" width="460"></p>
<p align="center"><sub>The first card: what is running, grouped by kind.</sub></p>

**A new container later.** Config → Containers → View → **New apps** decides what happens to a container that turns up after that:

| New apps | What happens |
|---|---|
| **Ask first** (default) | The same card, for the new ones only, with **Add**, **Ignore** and **Not now**. Untick one and choose Add: the unticked ones are ignored. |
| **Add straight away** | It goes on the dashboard at once, and a row in the notifications bell offers **Undo**, **Move** and **Done** for as long as you have not answered. The row waits there, with no card in the corner. |
| **Propose in the Inbox** | It waits in the inbox, where **Promote** fills in the bookmark form and **Ignore** keeps it away ([§13.1](#131-getting-links-in)). |

<p align="center"><img src="screenshots/manual.md/14-discovery-ask.jpg" alt="The card for one new container: New on this server, Plex is running here, at 192.168.1.10:32400, Goes to Home in Media, with the buttons Add, Ignore and Not now" width="460"></p>
<p align="center"><sub>Ask first: one new container, and where it would go.</sub></p>

A container that was already there when nextDash first looked is not new, so it is not asked about again. **Suggest new apps** turns all of it off. **Ignored apps** lists every app you turned down; **Remove** lets nextDash notice it again.

<p align="center"><img src="screenshots/manual.md/14-discovery-config.jpg" alt="Config, Containers, View: the New apps panel with Suggest new apps ticked and New apps set to Ask first, and the Ignored apps panel listing portainer and watchtower, each with Remove" width="700"></p>
<p align="center"><sub>Config → Containers → View: the choice, and the apps you turned down.</sub></p>

**Labels.** On the container itself, these steer the bookmark:

| Label | Meaning |
|---|---|
| `nextdash.url` | The address to use; wins over everything else. |
| `nextdash.name` | The bookmark's name instead of the container's. |
| `nextdash.category` | The category instead of the detected kind. |
| `nextdash.icon` | An icon-set name or an image address. |
| `nextdash.hide` | `true`: never propose this container. |

```yaml
services:
  grafana:
    image: grafana/grafana
    labels:
      - nextdash.url=https://grafana.lan
      - nextdash.category=Monitoring
```

<a id="1511-other-docker-hosts"></a>

### 15.11 Other Docker hosts

The view can show the containers of other machines next to this one. Add a host under **Config → Containers → Connection → Other Docker hosts**; up to four. Once there is one, a strip above **Containers | Disk** has a tab for **This host** and one per host. Pick a tab and the list, the side panel, the logs and the live logs all read from that host; the last tab you used is remembered.

A host is reached in one of two ways:

| Connection | Address | For |
|---|---|---|
| **tcp** | `host:port` of a Docker socket proxy | A proxy that only lets through what you allow. Plain HTTP: keep it on a network you trust. |
| **tls** | `host:port` of the daemon's own TLS port (usually 2376) | The CA that signed the daemon's certificate, and a client certificate and key when the daemon asks for one. |

**Test** checks the address before or after saving and says why it fails: refused, no answer, a certificate that does not match, a client certificate turned down. Certificates are saved on the server and never shown again; leave a field empty on **Edit** to keep what is saved. They are part of a backup, like the other secrets, and **Remove** deletes them.

A host is read-only until you switch on **Allow actions** for it; then start, stop, restart, pause, unpause and remove work on its tab, with the write token if you set one. `NEXTDASH_DOCKER_CONTROL` only applies to this host.

**Check for updates** works on a host's tab too: nextDash asks that host which image each container runs and the registry what the tag is now, and puts an arrow before the name of a container that is behind. The same schedule as the local check (Config → Containers → Updates) covers every host; a host that does not answer is tried again after an hour at the earliest. nextDash only shows the state: updating is done on that host, and skip and hold do not exist there. The header's update count is this host's only.

What stays with this host: updating and rolling back, the Disk tab, the timeline, notices, the statistics, the widgets and the assistant's container tools. Settings kept by container name (hidden, muted, updated automatically, a web address or an icon of your own) are for this host's containers only, so a tab of another host does not offer them. Leaving the view puts the palette and search back on this host. Port links on another host's tab open that host's address.

<a id="1512-compose-stacks"></a>

### 15.12 Compose stacks

A container started by Docker Compose belongs to a **stack**. The stack has a panel of its own where you read its compose file, edit it, check it and run it, without a terminal on the host.

**Opening it.** With **Group by project** on, each stack's heading has **Files**; in a container's panel the chip **Compose stack {name} ›** leads to the same place, and **Back** returns to the container. A stack's heading says **Edited, not applied** when its file changed after the last Up nextDash ran (only stacks nextDash started are followed, so a stack changed outside nextDash is not flagged).

**Setting it up.** nextDash sees a stack's files only where they are mounted into its own container. `NEXTDASH_COMPOSE_MAP` says where a stack folder on the host appears inside nextDash, as `hostPrefix:containerPrefix`, comma separated:

```yaml
services:
  nextdash:
    volumes:
      - /opt/stacks:/stacks:ro        # read-only is enough to read; use :rw to edit
    environment:
      - NEXTDASH_COMPOSE_MAP=/opt/stacks:/stacks
```

The paths come from the labels Docker put on the containers, so you name only the folder, never a project. A file must be a regular file of at most 1 MiB, end in `.yml` or `.yaml`, and still lie under the mapped folder after links are followed. **Config → Containers → Connection** shows the folders the map resolved to, what it refused, or the variable to set when there is none. With no map the panel says what to add instead of showing files.

| Variable | For |
|---|---|
| `NEXTDASH_COMPOSE_MAP` | Where stack folders appear inside nextDash (`/opt/stacks:/stacks`) |
| `NEXTDASH_DOCKER_CONTROL=1` | Editing, Up, Down, Pull and Restart; without it the panel only reads |
| `NEXTDASH_COMPOSE_IMAGE` | The helper image that runs `docker compose` (default `docker:29.7-cli`) |
| `NEXTDASH_COMPOSE_SOCKET` | The Docker socket's path on the host, when nextDash cannot tell from its own mounts |
| `NEXTDASH_COMPOSE_DOCKER_CONFIG` | A folder with `config.json`, mounted read-only into the helper, so a pull can use your registry logins |
| `NEXTDASH_COMPOSE_HOME` | The home folder on the host that `~` and `${HOME}` in a compose file stand for, when nextDash cannot tell from the running containers. Without it, **Up** and **Update** of such a stack are refused |

**The tabs.**

- **Services**: every service of the stack with its state, health, ports and image, and round **Up**, **Pull** and **Restart** buttons that act on that service alone. The panel opens here.
- **Compose** and **.env**: the file as text. Values under keys like `password`, `secret`, `token`, `key`, `cred` or `private`, credentials inside a URL, and every value in a `.env` are shown as `••••••`; each has its own **Reveal**, which asks the server for that one value, never cached. When a file cannot be parsed, it is masked line by line, so nothing slips through.
- **Logs**: one log for the whole stack, each line tagged with its service. Chips filter by service; search, **Filter**, stdout/stderr, last *N* lines, timestamps, wrap, copy and download work as in a container's log ([§15.8](#158-the-logs-window)). **Pause** (`p`) holds new lines while the connection stays open; **Open logs window** shows the stack in the large window. A stopped or recreated service is picked up again by itself, and a dropped connection retries and then offers **Reconnect**.
- **Backups**: the last 20 copies of each file, made before every save. **Restore** asks first and copies the current file before it puts the old one back; **Diff** shows what a restore would change.

<p align="center"><img src="screenshots/manual.md/14-stack-services.jpg" alt="The stack panel of the arr stack on its Services tab: Sonarr and Radarr with their state, health, ports and image, each with round Up, Pull and Restart buttons, and Up, Down, Pull and Restart in the heading" width="384"></p>
<p align="center"><sub>A stack's services, with the stack's own buttons in the heading.</sub></p>

**Editing a file.** **Edit** on the Compose or .env tab turns the text into a box with an unsaved marker, **Save** and **Reload**. Save sends the version it loaded, so a file that changed on disk since is refused and you choose **Reload** or keep editing. A YAML error shows its line and column and puts the cursor there; a file on a read-only mount, or one nextDash may not write, says which instead of offering Save. `Ctrl/⌘ + S` saves and `Tab` types two spaces (`Esc`, then `Tab`, leaves the box). nextDash's own stack is never editable. A `.env` saved with its values still masked keeps every one of them exactly as it is on disk; the mask is never written as a value.

- **Check** runs `compose config` on the text in the box, saved or not, and marks the line it names, with a **Go to line** link. A text over 96 KiB goes straight on to Save, since Up checks it.
- **Changes** shows the diff of your edit against the file on disk before you save.
- **Apply** checks, saves and runs Up, as one list of steps under the box. A text that fails the check is never written (*nothing was written*); a failed Save starts nothing; a failed Up leaves the file as saved and offers the previous copy. A `.env` has no Check; Apply saves it and runs Up.

<p align="center"><img src="screenshots/manual.md/14-stack-compose.jpg" alt="The Compose tab of the arr stack in edit mode: the file as text with a masked value and an unsaved marker, a Check passed message, Save, Check, Apply, Reload and Close, and the Changes chip" width="384"></p>
<p align="center"><sub>Editing a compose file: Check, Changes and Apply.</sub></p>

**Running it.** **Up**, **Down**, **Pull**, **Restart** and **Pull and Up** sit in the stack's heading, with the output as it runs in the same progress list as a container update. nextDash runs `docker compose` in a short-lived helper container with the stack folder at its own host path, and removes the helper whatever happens. Down asks first and says that volumes and images stay; Up, Pull and Up and Apply ask once, because services whose file or image changed are recreated, and variables that exist only in your shell or an env file you passed by hand are blank in the helper. Up stops before it starts when a `${VAR}` the files use is set nowhere. A pull that takes over 30 minutes is stopped with nothing changed; a start that takes over 10 minutes is left to finish, and the next run is refused until it is done. For a minute after Up, nextDash follows the stack's containers and raises a container notice ([§15.9](#159-notices)) for a restart loop, an unhealthy or a failed one.

**What it does not do.** The buttons are disabled, with the reason, with control off, on nextDash's own stack and on another Docker host ([§15.11](#1511-other-docker-hosts)). Down never removes volumes. Backups hold secrets as they were, so they stay out of the settings backup ([§20](#20-data-backups-and-import)).

<sub>[↑ Contents](#table-of-contents)</sub>

---

<a id="1513-the-service-overview"></a>

### 15.13 The Service overview

A service usually lives in several places: a bookmark, a monitor, a container and a feed of releases. The Service overview puts them on one screen, so you can answer "is Sonarr down, and why?" in one place.

It opens as a large window over the view you are in, and as a full-screen sheet on a phone. `Esc`, a click beside it, the close button or the browser's Back button take you back to where you were.

**Opening it.** Use **Service overview** in the Bookmarks panel (it has its own row under **Open**, **Edit** and **Re-check**) or in a container's side panel, type `:service <name>`, or press `l` on a selected bookmark on the dashboard. The right-click menu of a bookmark that has a container, a monitor or a network check offers it too, and so does the menu of a container here. Every service in **Config → Status page** has the same button. The page has an address of its own: `/#service?url=…&page=…` for a bookmark and `/#service?container=<name>` for a container.

**What it shows.** The title bar holds the name, the address and the actions. Under it a status line says *All good* or *Incident since 14:21*, followed by the key figures: 30-day uptime, the response time and, for a running container, its CPU and memory. Only the sections that have something show. What is missing folds into one *Not set up yet* card.

- Health: the 30-day uptime strip, with uptime over 24 hours, 7 days and 30 days, and each network check of the bookmark ([§11.14](#1114-the-tests-tab-network-checks)).
- The container: state, image, version, ports and age. A running container also shows its CPU over the last hour and its memory, read every ten seconds while the section is on screen and the tab is visible.
- One timeline with the container's events and updates, the outages of the address and of each check, and new releases from the feeds you watch, newest first.

**Logs, releases and a note.** The **Logs** strip opens the same reader as the container panel ([§15.8](#158-the-logs-window)) inside the page. Nothing is requested until you open it, and without the write token it says *Logs need the write token*. **Show releases from GitHub** asks the container's source for its release notes only after you click; opening the page never contacts GitHub. The **Note** saves when you leave the field, as in the Bookmarks panel. A container without a bookmark has no note.

**Acting.** Restart, Start, Stop and Update appear only when **Allow actions** is on, and never for the container nextDash itself runs in. Each asks first, and answering does not close the page.

**Other Docker hosts.** The same ways in work on the tab of another host: **Service overview** in its panel and menu, and `:service <name>` while that tab is open. A link you made by hand between a container and a bookmark is stored per host. The automatic match (port, subdomain, title) reads that host's own address, and other hosts are only asked when the bookmark has no container here. A remote container's start, stop and crash history and its update history are kept for this host only, so its timeline holds the bookmark's events and says *Timeline only for this host*. Start, stop and update stay on that host's tab in Containers.

**Staying current.** The window refreshes when a container changes state or a check changes, and every 30 seconds while the tab is visible. It only listens while it is open.

**For MCP and the assistant.** The read-only tool `service_get` returns what the page shows for a bookmark or a container: status, uptime, network checks, watched feeds, the container and the timeline. It never returns environment variables, labels, mounts, log lines or healthcheck output. With **Containers read** off it leaves the container out and does not ask Docker ([§24.6](#246-the-mcp-endpoint)).

<details>
<summary>📷 Screenshot: The Service overview</summary>

<p align="center"><img src="screenshots/manual.md/15-service-overview.jpg" alt="The Service overview of Sonarr: a status line that says All good, uptime over 24 hours, 7 days and 30 days, the container with its image and version, and a timeline with an update, an outage of 14 minutes and a new release" width="860"></p>
<p align="center"><sub>One service on one screen: status, uptime, the container and a timeline of what happened.</sub></p>

</details>

<a id="16-widgets"></a>

## 16. 🧩 Widgets

> [!NOTE]
> **In short:** widgets are blocks beside your categories that show something other than links: health, feeds, system figures, a to-do list. The Custom widget reads figures from any service that answers in JSON.

A page holds categories and, beside them, **widgets**: blocks that show something other than links. Categories and widgets share one order.

<p align="center">
  <img src="screenshots/manual.md/15-widgets.jpg" alt="A page with widgets among its bookmarks: processor, feeds, inbox, certificates, disks and a to-do list" width="860">
</p>
<p align="center"><sub>Widgets stand beside the categories: processor, feeds, inbox, certificates, disks and a to-do list.</sub></p>

<a id="161-the-kinds"></a>

### 16.1 The kinds

*Are the links still good?*

| Kind | Shows |
|---|---|
| **Health** | Broken, down, changed and fine; each figure opens its filter |
| **Uptime** | Monitored bookmarks, worst first, with a heartbeat. **Show the response time of the last day** adds a small line and the latest figure beside each row that is up |
| **Garden** | Every monitored bookmark as a plant that grows with the days without an outage and droops while the service is down. What each state means, and why the garden is there: [§16.7](#167-the-garden). A new install starts with one, and an existing dashboard gets one once |
| **Certificates** | Certificates close to expiry, per host. **Also list domains** adds the domains that run out in the same window |
| **Domains** | Domain registrations close to expiry, per registered domain, and the domains no registry gives a date for |
| **Health trend** | How the collection's health has moved, drawn like the summary in Collection health |
| **Network tests** | The network checks you pick ([§11.14](#1114-the-tests-tab-network-checks)), from what is already measured: the widget runs nothing. Three looks: **Rows** (name, state and last result), **Tiles** and **Heartbeat** (a strip of the last day per check); one or two columns follow the tile's width. A check that was removed says *check removed* |

<p align="center"><img src="screenshots/manual.md/15-uptime.jpg" alt="The Uptime tile: five monitored addresses, worst first, each with its uptime and a heartbeat bar, and 2 more" width="380"></p>
<p align="center"><sub>The Uptime tile.</sub></p>

*What is arriving?*

| Kind | Shows |
|---|---|
| **Inbox** | How much is waiting, and how old the oldest is. A line under the rows counts the snoozed links (*3 asleep*); a link saved from another tab or the extension shows without a reload, and a snoozed link comes back when it wakes |
| **Unsorted** | Links kept from the inbox without a page yet: newest first, at random, by one tag or grouped under every tag, with each address under its title. A row opens the Bookmarks view on Unsorted, with that bookmark's side panel; the overflow row reads **Open Unsorted**. |
| **Sources** | What each import source last did |

*What needs tidying?*

| Kind | Shows |
|---|---|
| **Neglected** | Bookmarks not opened in a long time |
| **Blind spots** | Never checked, checked long ago, or not watched |
| **Duplicates** | The same address stored more than once |
| **Archive** | How many bookmarks have a copy, and which broken ones have none |
| **Trash** | What is in the trash and when it goes |
| **Backups** | The age of the newest automatic backup, and whether the last run failed |

*How is this machine doing?*

| Kind | Shows |
|---|---|
| **Processor** | CPU use and the load average |
| **Memory** | What is really in use; the file cache counts as free. **Amber from (% used)** and **Red from (% used)** set where the figure changes colour |
| **Disks** | Used, free and reserved space on the disks you name. **Amber from (% used)** and **Red from (% used)** set where the figure changes colour |
| **Containers** | Running and total containers, failing healthchecks and recent restarts; opens the Containers view, and its update figure links to `#docker?filter=updates`. The figures you tick can add **updates waiting** (a skipped or held one does not count), **reclaimable** disk space (what the Disk tab last measured, measured again in the background once it is six hours old, a dash before the first) and **incidents** in the last 24 hours (crashes and turns unhealthy, from the timeline). **Name the three busiest by CPU** lists them under the figures. Nothing ticked means every figure. |
| **Container list** | The containers themselves, one row each: one column on a narrow tile, two on a wide one. Its settings choose **running only** or **all**, the order (**problems first**, name, longest or shortest uptime, CPU or memory, busiest first), what stands on the right of a row (uptime, the image tag, CPU and memory, or nothing) and where a click goes: the container in the Containers view, or its web UI. A problem (unhealthy, stopped, an update) replaces the uptime on its row. |

<p align="center"><img src="screenshots/manual.md/15-container-list.jpg" alt="The Container list tile: 7 of 7 running, immich-server unhealthy, sonarr with an update, and the rest with their uptime" width="380"></p>
<p align="center"><sub>The Container list tile; a problem takes the place of the uptime.</sub></p>

Those five report on the machine nextDash runs on. Four more read the other machines, through a [Beszel](https://beszel.dev) hub:

| Kind | Shows |
|---|---|
| **Beszel systems** | Every system the hub watches, a dot for its state. Narrow, the name and the reading closest to its limit (*disk 88%*); wide, a table with processor, memory and disk as bars, the temperature and the uptime |
| **Beszel system** | One system: processor, memory and disk as bars, with its temperature and uptime; wide, the processor's last hour beside them, with the load and the network |
| **Beszel attention** | Only the systems that need a look (down, waiting or paused, or running hot or full), under a count of how many are up and down; wide, with the reason, and since when for a system that is not up. When none do, one line says all are fine |
| **Beszel storage** | The disks of every system, the fullest first: the root disk and every extra disk the agent watches. Wide, grouped per system |
| **Glances** | One host of the Glances page: *Healthy*, *Warning* or *Critical*, and three meters or the processor's last hour; a host that does not answer says since when, never its old figures |

A system that is down shows that it is down and since when, never a figure: the readings Beszel keeps for it are from before it went down. A reading turns amber at 80 % and red at 90 % (a temperature at 70 °C and 85 °C).

<p align="center"><img src="screenshots/manual.md/15-beszel.jpg" alt="The Beszel systems tile, two columns wide: nas, htpc and pihole with bars for processor, memory and disk, their temperature and uptime, nas's disk amber at 88 % and htpc's processor red at 91 %, and vps-01 down for 14 minutes" width="760"></p>
<p align="center"><sub>Beszel systems, two columns wide.</sub></p>
<p align="center"><img src="screenshots/manual.md/15-beszel-system.jpg" alt="The Beszel system tile for nas, two columns wide: bars for processor, memory and disk with the temperature, and the processor's last hour beside them" width="760"></p>
<p align="center"><sub>Beszel system, with the last hour beside the readings.</sub></p>
<p align="center"><img src="screenshots/manual.md/15-beszel-narrow.jpg" alt="Beszel attention and Beszel storage, one column each: 3 up and 1 down with vps-01, htpc and nas listed, and the disks fullest first, nas disk3 at 93 %" width="560"></p>
<p align="center"><sub>Beszel attention and Beszel storage, one column wide.</sub></p>

*How is the Unraid server doing?*

| Kind | Shows |
|---|---|
| **Unraid** | The server at a glance, a line each: array, used, parity, disks, alerts, VMs and the UPS, with the worst problem in colour; wide, it adds the newest alert |
| **Unraid array** | The array's disks by group (parity, array, cache), each with its fill and temperature or its problem; a sleeping disk is grey. A disk is hot at 45 °C when it spins and at 60 °C when it is an SSD or NVMe, and full at the usage warning set for it in Unraid, else at 90 %. Narrow, only the disks with a problem, or *N disks fine* |
| **Parity** | The last parity check, or the running one with progress, speed and time left; wide, its history |
| **Shares** | Where the shares live (the array, each cache pool, or both when a share overflows from one to the other), each place with its fill and free space, and the shares on it: their names when wide, how many when narrow. Unraid reports a share's space as that of its place, not its own. Its settings choose how many places |
| **VMs** | How many virtual machines run, and which are paused, stopped or crashed; its settings choose how many rows |
| **UPS** | Charge, runtime and load; amber when the server runs on battery |
| **Unraid notifications** | Unraid's unread notifications, newest first, the alerts in red; its settings choose how many rows |

These read one server, set once under Config → Unraid ([§16.6](#166-unraid-widgets)).

*What is happening around you?*

| Kind | Shows |
|---|---|
| **Weather** | Current conditions and a forecast (3 days, 5 days or 24 hours), from the settings under Appearance → Date & weather; wide, it adds what it feels like, the wind, the humidity and the chance of rain. With more places set there, buttons switch between up to three |
| **Calendar** | What is coming up, from the **Calendar feed URL (.ics)** under Appearance → Date & weather |
| **RSS** | The newest articles from up to ten feed addresses set on the widget, merged newest first |
| **Watch feeds news** | The sites with new items from the feeds you watch ([§14](#14-watch-feeds)). **Layout**: *Sites, one row each*, *Headlines with pictures* or *Compact chips*. It fetches nothing itself; every way in leads to the news window |
| **Notes** | A text of your own, read as Markdown, with checkboxes you tick on the tile; up to 6,000 characters |
| **Clock** | The time where you are, and in the other places you add as **Name=Region/City** (for example `Tokyo=Asia/Tokyo`), with *tomorrow* or *yesterday* where the date differs. **Look** is *A large clock face, other places below it* (the first three places) or *Plain lines of time*. The face can show a seconds hand, and, two columns wide, the moon with its phase and sunrise, sunset and the hours of daylight for the weather location (Appearance → Date & weather). **Use a 12-hour clock** and **Show today's date** are switches |
| **Timer** | A kitchen timer or a pomodoro that counts down in the browser ([below](#the-timer-widget)) |
| **Countdown** | The days left to a **Date**, or since it. The widget's title says what it counts to. An optional **Time of day** and **Count in hours and minutes near the end** switch the figure to hours and minutes in the last two days |
| **Tabs** | Several widgets of the page in one tile, one tab each. **Widgets in the tabs** lists the other widgets of the page; each one you tick becomes a tab, in page order, and leaves the grid while the tabs hold it. Up to six tabs; a widget sits in one Tabs widget at most, and a widget moved to another page leaves the tabs. Its settings stay under Widgets. Only the tab in view is drawn |

<p align="center"><img src="screenshots/manual.md/15-weather.jpg" alt="The Weather tile: rain at 16 °C in Leiden and the next five days" width="380"> <img src="screenshots/manual.md/15-rss.jpg" alt="The RSS tile: five headlines, newest first, each with its age" width="380"></p>
<p align="center"><sub>The Weather and RSS tiles.</sub></p>

<p align="center"><img src="screenshots/manual.md/16-clock-face.jpg" alt="A Clock widget two columns wide: an analogue face with the date and three places under it, and the moon, sunrise and sunset beside it" width="560"></p>
<p align="center"><sub>The Clock, two columns wide.</sub></p>

<p align="center"><img src="screenshots/manual.md/16-tabs.jpg" alt="A dashboard with a Tabs tile, at a glance, holding three widgets as tabs named Health, Weather and Notes, with the Weather tab open, beside a Clock, a Countdown and two Jellyfin tiles" width="860"></p>
<p align="center"><sub>A Tabs tile: three widgets of the page in one tile, one tab each.</sub></p>

*What is new to watch?*

| Kind | Shows |
|---|---|
| **Jellyfin** | What was added to your Jellyfin server lately, with the posters from your own library: a film or series with its poster, an episode under its series' poster. Four layouts: **list**, **strip** (a tab per library), **hero** (the newest large on its backdrop) and **grid**. See below |
| **Emby**, **Plex** | What was added to your Emby server lately, or to Plex (read through Tautulli), with the same four layouts as Jellyfin. See below |
| **Jellyfin — now playing**, **Emby — now playing**, **Plex — now playing** | Who is watching what right now, and how far along they are. It refreshes every 10 seconds by default |
| **Sonarr**, **Radarr** | The episodes and films coming up in the next days (a week unless you choose up to 30), a film released today staying on the list until the day is over, and what is downloading, with posters. The same four layouts; in the strip, *Upcoming* and *Queue* are the tabs |
| **Seerr** | Requests in Overseerr or Jellyseerr, under *Pending*, *Approved* and *Available*, with who asked and the poster. Show every request or one state, films, series or both, from everyone or one person |
| **qBittorrent**, **SABnzbd** | What is downloading, paused and finished, with progress, speed and time left, and the client's speeds and counts on top. As one list or a tab per part (*Downloading*, *Paused*, *Done*). Without posters, and in the order you choose |
| **Jellystat** | Who watched what, from Jellystat: the **recent plays** (title, who, how long ago), the **most viewed** and the **most active people** over a period you choose, and a line of **totals** (plays and time watched). Each part is optional. Narrow, one part at a time behind small tabs; two columns wide, side by side |
| **Bazarr** | The subtitles that are missing, with the languages still wanted (`nl`, `en+hi`, `en+forced`), movies and episodes taking turns; the subtitles **fetched lately**, with the language, the provider, Bazarr's score and *upgraded* where one replaced an older one; and a line of **totals**: movies missing, episodes missing and providers in trouble. Each part is optional |
| **Prowlarr** | The **indexers** that are on, with their queries, grabs, failures and average answer time, a paused one first; **what needs attention**, which is Prowlarr's own health messages and the indexers it has paused, with when they are tried again; and a line of **totals**. Each part is optional |
| **Immich — photos** | Photos from one Immich library: **one photo, large** (with the day it was taken), a grid, a strip, or one large with the rest as a list. They come from the whole library, the favorites, one album, one person, *On this day, in earlier years* or a *Photo of the day*, in random, newest-first or oldest-first order, and a video shows as a still if you allow videos. A click opens the photo in Immich, or its details here |
| **Immich — slideshow** | The same photos, one at a time. It changes photo every few seconds (fade, slide or cut), has *Previous*, *Play or Pause* and *Next*, loads the next photo ahead, waits while the pointer or the keyboard is on it or the tab is hidden, and starts paused when your device asks for less motion |
| **Immich — albums** | The albums, all of them, the shared ones or only your own, as a list with covers, a strip, a grid or the newest large with the rest as a list, sorted by last change, name, the date of the photos or the number of photos |
| **Immich — people** | The people Immich has recognised, as faces in a row, a grid or a list, optionally only those marked as favorite, with how many photos each is in |
| **Immich — status** | The server at a glance: photos and videos with what they take, the disk the library lives on, the background jobs and the ones that failed, the duplicates found, and the Immich version with a note when a newer release is out. Each part is optional. Totals and jobs are an administrator's: a key of an ordinary user gets a note instead. A failed job also gets a row in the bell |

<p align="center"><img src="screenshots/manual.md/15-jellystat.jpg" alt="The Jellystat tile, two columns wide: a line of totals with 214 plays and 61 hours watched, and beside each other the recent plays, the most viewed and the most active people" width="560"></p>
<p align="center"><sub>Jellystat, two columns wide: totals on top, then the recent plays, the most viewed and the most active people.</sub></p>

<p align="center"><img src="screenshots/manual.md/15-bazarr.jpg" alt="The Bazarr tile, two columns wide: totals of 18 movies and 3 episodes missing and no provider in trouble, with the missing subtitles and the recently fetched ones beside each other, each with its language chips" width="560"></p>
<p align="center"><sub>Bazarr: what is still missing, in which language, and what came in lately, with the provider and the score.</sub></p>

<p align="center"><img src="screenshots/manual.md/15-prowlarr.jpg" alt="The Prowlarr tile, two columns wide: five of seven indexers on, queries, grabs and failures in the totals, the indexers with a paused one first, and what needs attention beside them" width="560"></p>
<p align="center"><sub>Prowlarr: the indexers with their queries and answer times, a paused one first, and what needs attention.</sub></p>

<p align="center"><img src="screenshots/manual.md/15-immich.jpg" alt="The five Immich tiles on one page: Photos as a row of six pictures with their dates, Albums as a list with covers, the Slideshow with one large photo and its date, People as two round faces with names, and Status with 32,571 photos, 1,462 videos, 140 GB stored, the disk at 45 percent and three failed jobs in red" width="860"></p>
<p align="center"><sub>The five Immich tiles: photos, albums, the slideshow, people and the server's status, with a failed job in red. The pictures are public-domain and CC0 photos from Wikimedia Commons.</sub></p>

*What is the network blocking?*

| Kind | Shows |
|---|---|
| **AdGuard Home** | Queries, how many were blocked, the last day by the hour, and the top blocked domains and clients. Four looks: *Pulse* (one large percentage and the last day, the default), *Leaderboard*, *Tiles* and *Mix* (two columns only); **Parts to show** picks the rest |
| **Pi-hole** | The same, with the number of domains on the lists, the query types and the upstreams as extra parts |

A click opens the top ten with a button to the service (or goes straight there when the click is set to open it). Fill in the address and the sign-in the service wants (AdGuard Home: username and password; Pi-hole: password) and press **Connect**; the sign-in stays on the server.

<p align="center"><img src="screenshots/manual.md/16-dns-pulse.jpg" alt="The AdGuard Home tile in the Pulse look: 31% blocked, 5,710 of 18,420, and a strip for the last day" width="380"> <img src="screenshots/manual.md/16-dns-tiles.jpg" alt="The Pi-hole tile in the Tiles look: queries, blocked, ratio and average" width="380"></p>
<p align="center"><sub>AdGuard Home in the Pulse look and Pi-hole in the Tiles look.</sub></p>

*What is going on at home?*

| Kind | Shows |
|---|---|
| **Home Assistant** | The entities you choose, with their value and since when, as loose items with their room, or a tab per room. Lights, switches, fans, scenes and scripts can be switched from the tile; locks, covers, doors and sensors only report |

<p align="center"><img src="screenshots/manual.md/15-home-assistant.jpg" alt="The Home Assistant tile: a ceiling light switched on, a temperature of 21.4 °C, a reading lamp switched off, a Start button for the scene Movie night and a closed back door, each with its room" width="380"></p>
<p align="center"><sub>The Home Assistant tile: loose items, each with its room.</sub></p>

And the **Custom** widget, which reads any service that answers with JSON ([§16.5](#165-the-custom-widget)).

A tile with a row limit shows what it left out (*5 of 12*). A figure on a tile is a link to the rows behind it.

**Settings per kind.** Besides the ones named above, the settings panel of these kinds offers the following. Switches are off unless a default says on. **Rows to show** is 1 to 20 and is five by default, except Sources (six) and Backups (three).

| Kind | Settings |
|---|---|
| **Processor** | **Refresh every (seconds)** (1 to 3600, 5 by default), **Show load average**, **Show core count** |
| **Memory** | **Refresh every (seconds)** (2 to 3600, 10 by default), **Show the file cache**, **Show swap** |
| **Disks** | **Disks to show** (paths such as `/mnt/user`), **Names for them** (written `path=name`), **Show a bar per disk** (on), **Show how full the file table is**, **Refresh every (seconds)** (5 to 3600, 60 by default) |
| **Containers** | **Refresh every (seconds)** (2 to 3600, 30 by default), **Name what is failing**, **Name what just restarted** |
| **Container list** | **Rows per column** (1 to 20, 6 by default), **Refresh every (seconds)** (5 to 3600, 30 by default) |
| **Health** | **Figures to show**: *Broken*, *Down now*, *Content changed*, *Healthy*; none ticked shows all four |
| **Uptime** | **Only what is down now**, **Show a sparkline per row** (on), **Only bookmarks with these tags**, **Rows to show** |
| **Garden** | **Only bookmarks with these tags**, **Plants to show** (1 to 20, 8 by default). What is down always gets a place |
| **Certificates** | **Expiring within (days)** (1 to 730, 30 by default), **Rows to show** |
| **Domains** | **Expiring within (days)** (1 to 730, 60 by default), **Rows to show** |
| **Health trend** | **Days to plot** (7 to 90, 30 by default) |
| **Network tests** | **What to show** (a table of the scheduled checks you already have, 40 at most; there is no free host), **Look** (Rows, Tiles, Heartbeat), **Order** (Problems first, Name), **Rows to show** (1 to 20), **Refresh every (seconds)** (30 to 3600, 60 by default). An exported page template keeps no check ids |
| **Jellystat** | **Topics to show** (recent plays, most viewed, most active people, totals line), **Period (days)** (1 to 365, 30 by default), **Libraries** (offered after Connect; only the totals and the recent plays follow them), **A click**, where it opens, **Items to show** (1 to 20, 5 by default), **Refresh every (seconds)** (60 to 3600, 300 by default) |
| **Bazarr** | **Topics to show** (missing subtitles, recently fetched, totals line), **A click**, where it opens, **Items to show** (1 to 20, 5 by default), **Refresh every (seconds)** (60 to 3600, 300 by default) |
| **Prowlarr** | **Topics to show** (indexers, needs attention, totals line), **Period (days)** (1 to 365, 7 by default), **A click**, where it opens, **Items to show** (1 to 20, 5 by default), **Refresh every (seconds)** (60 to 3600, 300 by default) |
| **Immich — photos** | **Show photos from** (the whole library, favorites, one album, one person, on this day, photo of the day), **Album** and **Person** (offered after Connect), **In what order**, **Include videos (as a still)**, **A picture fills its space** (by cropping, or whole with bars), **Caption** (none, or the day it was taken), **Layout**, **Photos to show**, **A click**, where it opens, **Refresh every (seconds)** (60 to 3600) |
| **Immich — slideshow** | The same as photos, without Layout, and **Seconds per photo** (3 to 300, 8 by default), **Between photos** (fade, slide, cut), **Start playing by itself** and **Photos in the slideshow** |
| **Immich — albums** | **Which albums** (all, shared, only my own), **Sorted by**, **Layout**, **A click**, where it opens, **Refresh every (seconds)** (60 to 3600) |
| **Immich — people** | **Only the people marked as favorite**, **Layout** (faces in a row, a grid or a list), **People to show**, **A click**, where it opens, **Refresh every (seconds)** (60 to 3600) |
| **Immich — status** | **Topics to show** (photos, videos and what they take; the disk the library is on; background jobs and the ones that failed; duplicates found), where it opens, **Refresh every (seconds)** |
| **Inbox** | **Rows to show**, **Show where each link came from** (on) |
| **Sources** | **Only sources that failed**, **Rows to show** |
| **Neglected** | **Not opened for (days)** (7 to 730, 180 by default), **Count bookmarks never opened** (on), **Only bookmarks with these tags**, **Rows to show** |
| **Archive** | **Count only the links that are already broken**, **Rows to show** |
| **Blind spots** | **Count as stale after (days)** (1 to 730, 30 by default), **Count bookmarks with checking switched off**, **Rows to show** |
| **Duplicates** | **Report from this many copies** (2 to 20, 2 by default), **Rows to show** |
| **Trash** | **Mark as urgent within (days)** (1 to 30, 7 by default), **Rows to show** |
| **Backups** | **List the backups themselves** (on), **Rows to show** |
| **Jellyfin — now playing**, **Emby — now playing**, **Plex — now playing** | **Hide who is watching** (hides the names of the viewers), **Refresh every (seconds)** (5 to 300, 10 by default) |

<a id="the-timer-widget"></a>

**The Timer.** The Timer widget counts down in the browser and needs nothing set up. **Kind of timer** is *Kitchen timer: one countdown* or *Pomodoro: focus rounds and breaks*.

- A kitchen timer has preset minutes (1, 5, 10 and 15; **Kitchen timer presets (minutes)** takes up to six whole minutes) and a box for your own.
- A pomodoro cycles focus, a short break and, after **Pomodoro: focus rounds before a long break** rounds (2 to 8), a long break. The lengths are settings too. **Pomodoro: start the next phase by itself** chains the phases. The tile shows the round and how many focus rounds you finished today.
- **Look** is *A ring around the time*, *Large time with a bar below* or *One compact row*.

A run survives a reload, and other tabs on the same device see it. It also ends on time when no page is showing it: you hear a chime (**Play a sound when time is up**, on by default), the tab title gets a ⏰ while the tab is hidden, and a quiet row waits in the bell until you stop the timer. **Also show a system notification** asks the browser for permission the first time you start a timer. A running timer lives in this browser only, so it changes nothing on other devices, and a change of settings applies from the next phase.

<details>
<summary>📷 Screenshot: The Timer widget</summary>

<p align="center"><img src="screenshots/manual.md/16-timer-widget.jpg" alt="A Timer tile: a ring around 01:00, four presets (1, 5, 10 and 15 min), a box for your own and a Start button" width="290"></p>
<p align="center"><sub>A kitchen timer, ready to start.</sub></p>

</details>

**Acting from a tile.** Some tiles can act on their service. The switch for it sits in the widget's settings and is off until you turn it on, and every action needs the write token. Home Assistant is the exception: its switch starts on, so existing tiles keep switching.

| Tile | What it can do |
|---|---|
| **Seerr** | Approve or decline a pending request. Decline asks for a second click. |
| **Sonarr**, **Radarr** | Start a search for an upcoming episode or film. |
| **qBittorrent**, **SABnzbd** | Pause and resume one download, or the whole client from the totals line. |
| **Pi-hole**, **AdGuard Home** | Pause blocking for 5 minutes, 30 minutes, an hour or until you resume it. |

The server reads the address and the key itself and only acts on a line the tile was showing. qBittorrent 4 and 5 both work.

<a id="162-adding-and-arranging"></a>

### 16.2 Adding and arranging

**Config → Widgets** is one list: **Your widgets**, one line for each widget you have. Above it are a search (title and type), a page picker (including **All pages**), a sort (grouped, page order, name, type) and, once rows are selected, a bar with **Show**, **Hide**, **Move to page…** and **Delete**.

**Add widget** opens the picker. Type to search the kinds by name or by what they show, `↑` `↓` to choose and `Enter` to add; the kinds are grouped, and the pane beside the list shows the kind you are on, with a small drawing of what it shows. With more than one page, a **page select** in the picker says where the widget goes. The first `Escape` empties the search, the next closes the picker.

<p align="center"><img src="screenshots/manual.md/16-widget-picker.jpg" alt="The Add widget picker: a search box and the kinds grouped by the question they answer, the Media group with Jellystat, Bazarr and Prowlarr among them, and beside the list a small drawing of Bazarr's tile" width="720"></p>
<p align="center"><sub>The picker: the kinds grouped by the question they answer, and what the chosen one shows.</sub></p>

- A kind that needs nothing, such as Notes, is added at once, on the page you picked.
- A kind that talks to a service (the media kinds: Jellyfin, Emby, Plex, Sonarr, Radarr, Seerr, Jellystat, Bazarr, Prowlarr, the five Immich kinds, qBittorrent and SABnzbd) opens a **Connect** screen: the address and, where it has one, the key. **Test** tries them and says what it found, or what to fix. A failed test never blocks you: **Add anyway** (or **Add without testing**) adds the widget as it is, and you can correct it in its settings.
- **Custom** is one of the kinds in the picker, under *And anything else*: any address that answers with JSON. Test the address on the Connect screen, add the widget, and choose its figures afterwards in the widget's settings ([§16.5](#165-the-custom-widget)).
- Beszel, Home Assistant, Unraid and Glances keep their connection in the widget's settings for now; they are added straight away and filled in there.

A widget added from the picker lands on **Your widgets**, with its settings open. The old addresses `/#config/widgets/catalogue`, `/#config/widgets/types` and `/#config/widgets/custom` still work: the first two open the Add widget picker, and `/custom` opens the wizard on Custom's Connect screen.

The **Tour** button beside the **ℹ** in Config → Widgets plays a short tour (four steps: the list, the picker, Connect and Test, and Custom).

Each widget is a card: a badge with the first letter of its kind, the title (click it to rename) with the kind under it, a small chip for the state of a kind that connects (**Not set up**, **Set up**, and after a Connect or a test **Connected** or **Not reachable**), the **Shown** switch, and (while the list spans all pages) its page. The chip only shows what is already known; it never asks a server by itself. **Settings** opens the card in place, across the whole row, with the three sections below; one card is open at a time, and opening another while the first has unsaved edits asks before it drops them. **Settings** in a widget's own menu on the dashboard opens that widget's card with every other one closed. The width that counts is the section's own, not the window's.

Each widget has a title, a width (one or two columns), the page it counts, a row count and the settings of its kind. With more than one page, **Page** above the width moves the widget to another page straight away, at the end of that page, with its sign-in and folded state; unsaved changes in the panel ask first. An **ℹ** explains the harder settings and **↺** resets them. The title and **Shown** save at once; the rest waits for **Save**.

Every widget's settings come in the same three folding sections, in this order, and a section with nothing in it is left out:

- **Connection**: how the widget reaches what it shows: an address, a host, the feed addresses, a key or sign-in, and **Connect** or **Test** where there is one. It opens on a widget that has no saved way in yet (and on a media service whose key is missing or whose server did not answer, with the reason in it) and starts folded on one that has; a media service's title adds how it stands, such as *connected*. Saving or connecting while you work in it leaves it open. For the processor, memory, disks and Docker it holds only the note on what the host needs, and starts folded.
- **Display**: what you see on the tile: the page, the width, what to show, the order, how many rows, the style and, for Custom, the figures. It is open.
- **Advanced**: how often it refreshes, how long an answer is kept, where a click goes, and when the widget shows. It is folded.

<a id="widget-when-it-shows"></a>

#### 🕒 When a widget shows

**A widget on every page.** In edit mode ([§4](#edit-mode)) the panel of any widget but a stack has *Show on pages*: *This page* or *Every page*. *Every page* puts a copy of the widget on each other page, with the same name and settings; change them on one page and the others follow. What each page keeps for itself is the place in its grid, the width, whether it is shown there and *Show on* (desktop or phone). *Delete* removes the copy from that page only; switch to *This page* and back to *Every page* to bring it back everywhere. A page you add later starts with the widget.

Every kind has, under Advanced, **Show from (time of day)**, **Show until (time of day)** and **Show on** (Mon to Sun). Outside them the widget is off the dashboard; its settings are kept. Set both times or neither. An end before the start runs past midnight. With no day ticked the widget shows every day, and so it does with all seven ticked.

A clock that shows only in office hours: **Show from** `08:00`, **Show until** `18:00`, **Show on** Mon to Fri. A widget for the night shift: from `22:00` until `06:00`, which runs past midnight into the next morning.

Open or shut a section yourself, or work in one, and it stays that way while Config is open, even as the panel redraws; close Config and they go back to these starting states. Save and Discard stay below the sections and cover all three.

Widgets share one order with the categories and are moved on the dashboard: drag the `//` in the title, or use the keys in [§7.4](#74-acting-on-a-category-or-widget). On a one-column dashboard (and on a phone) a wide widget narrows itself and keeps the important half.

A tile drawn wide adds the readings a narrow one leaves out: the load average behind the processor's percentage, the container that is failing by name, used and total beside free space, what the weather feels like, the date a certificate expires, when an import last ran. Lists of rows run in two files instead of one. This follows the width the tile actually got, so narrowing the dashboard takes it back at once.

<a id="163-on-the-dashboard"></a>

### 16.3 On the dashboard

- A widget's title sits on a lighter strip with a line under it, and its handle is a small panel where a category has `//`; it is dragged the same way. **Widget background** and **Widget opacity** under Appearance → Surfaces set how it looks ([§17.3](#173-surfaces)).
- Click the title, or `Enter` on the header, to fold a widget. `.` folds everything. The state is kept per page.
- Right-click the title to rename, change the width, fold, open the settings, **move it to another page** (**Move to page…**, the same move as in Config → Widgets, keeping its sign-in and folded state), **Duplicate** it or **close** it. **Duplicate** makes a copy right after the widget, with the same settings and sign-in. A widget with a title gets *(copy)* added to it. Closing hides it and keeps its settings; Config → Widgets switches it back on.
- The menu of the media widgets, Beszel, Home Assistant and Custom has **Refresh now**, which asks the service again instead of waiting for the next refresh.
- The arrow keys walk through a widget's rows; `Enter` does what a click does. See [§7.4](#74-acting-on-a-category-or-widget).
- Widgets that read something outside refresh on their own interval, and not at all while the tab is hidden.

**Calendar**: your server fetches the feed (the private ICS address from your calendar app, not its web page), shares one copy between widgets and refreshes it every 15 minutes. A recurring event shows every occurrence that falls within the widget's look-ahead, at the same local time on both sides of a clock change; skipped, extra, moved and cancelled occurrences show as your calendar app set them. A repeat pattern the widget cannot read (such as *the last weekday of the month*) shows only its first occurrence. Changing the address redraws the widgets at once.

**RSS**: your server fetches each feed and caches it for 15 minutes. A headline shows the feed's summary on hover or focus; on a touch screen a tap or a press and hold opens a sheet at the bottom with the summary and the buttons **Open article**, **Open in a new tab** and **Close**. Rows past the row count fold into a **more** row. A feed that fails does not empty the tile. Some feeds put the same number or tag in front of every title; **Title: remove or find** cuts a pattern out of every title and **Replace with** says what goes in its place (empty removes it). The pattern is a regular expression of at most 200 characters, checked by the server when you save, in the dialect that Go uses, which has no lookahead. **Suggest** reads the feed's own titles and proposes a pattern for a beginning most of them share (an advisory number, brackets) or a ` | Site name` ending, only when at least four in five agree and no title would be emptied; it never applies one by itself. A line under the fields shows the first title the pattern changes, before and after. A pattern that would leave a title empty keeps that title as it was. The titles are changed when they are shown; the feed's own titles stay as they are.

<p align="center"><img src="screenshots/manual.md/16-rss-title-cleanup.jpg" alt="The settings of an RSS widget: Title: remove or find holds a suggested pattern that cuts the advisory number and its severity off the front, Replace with is empty, and under them the first title before and after" width="520"></p>
<p align="center"><sub>A suggested pattern, and what it does to the first title it changes.</sub></p>

**Jellyfin**: fill in the server's address and an API key (Jellyfin: Dashboard → API Keys) and press **Connect**. The server tries both and says *Connected to* the server's name and version, then fills the choices below: **Read as** (a user, or no one for the newest of everything) and the **Libraries** that exist, so nothing is typed by id. Then the **Layout**, what **A click** does (open the item in Jellyfin, or show its details here first), where it opens, **Hide what was watched**, **Items to show** (in the strip, per library) and how often to ask Jellyfin (a minute at least). The key stays on the server: the tile and its posters come through nextDash, which keeps the posters in `data/media-images/`, shared by all the media tiles (up to 200 MB, oldest out first, not in backups; the `data/jellyfin-images/` folder of v1.19.4 is removed the first time a poster is stored). When Jellyfin cannot be reached, the tile keeps the last list and says how old it is. Jellyfin also has a Custom widget preset for its library counts ([§16.5](#165-the-custom-widget)).

**Emby**: set up exactly like Jellyfin, with the Emby server's address and an API key (Emby: Dashboard → API Keys). **Plex**: the address is **Tautulli's**, not Plex's, and the key is Tautulli's API key (Settings → Web Interface → API key): it only reads, where Plex's own token opens the whole account. After Connect it offers the libraries; Tautulli has no user to read as. Pictures come through the nextDash server, so a key never sits in a page. Each *now playing* tile is set up the same way as the widget it belongs to.

**Sonarr**, **Radarr**, **Seerr**, **Jellystat**, **Bazarr**, **Prowlarr**, **Immich** (five kinds, one setup), **qBittorrent**, **SABnzbd**: set up the way Jellyfin is: the address, the key and **Connect**, which says *Connected to* with the version. Where to find the key:

| Service | Key | Chosen after Connect |
|---|---|---|
| Sonarr, Radarr | Settings → General → API Key | — |
| Seerr | Settings → General → API Key, with the `==` at the end. A key copied without it is mended | **Requested by**: everyone, or one person |
| Jellystat | Settings → API Keys | **Libraries**: all, or some. Only the totals and the recent plays follow the choice; the most viewed and the most active count every library |
| Bazarr | Settings → General → Security | — |
| Prowlarr | Settings → General → Security | — |
| Immich | Account Settings → API Keys, header `x-api-key`. Tick all permissions, or at least read for asset, album, person, memory and user; the Status tile also needs server, job and duplicate, and an administrator's key for the totals and the jobs | **Album** and **Person**, for the photo kinds set to one album or one person |
| qBittorrent | **Sign in with** **Username and password** (every version), or **API key** (Options → WebUI, 5.2 and later) | **Category**: all, or one |
| SABnzbd | Config → General → API Key | — |

Then the settings of the kind. Sonarr and Radarr: **Show** (what is coming, what is downloading, or both) and **Look ahead** (1–30 days). Seerr: **Show** (every request, waiting for approval, approved and on its way, or arrived) and **Films or series**. Jellystat, Bazarr and Prowlarr: **Topics to show**, one switch per part, and for Jellystat and Prowlarr a **Period** of 1 to 365 days (30 and 7 by default). A figure a service could not give shows as a dash, never as a zero, and the tile says that part of it could not be read; Bazarr's times are read in the time zone Bazarr reports, and Prowlarr's search history is never read, because it carries the key of every search. qBittorrent and SABnzbd: **Show** (everything, downloading, paused or finished), **Order** (newest, furthest along or fastest first), **Leave out what has finished**, **Leave out the speeds on top**, and a layout of **One list** or **A tab per part**. All of them: **A click** (open the item in the service, or show its details here first), where it opens, **Items to show** and **Refresh every**, which is a minute at least for the first three, 15 seconds for the download clients, which change while you look. The keys stay on the server, as with Jellyfin. Seerr's posters come from TMDB, which your server fetches without any key. A failure keeps the last answer and says how old it is; a refused key or sign-in says so on the tile.

**Home Assistant**: fill in the address of your Home Assistant (`http://homeassistant.local:8123`) and a **long-lived access token** (Home Assistant: your profile, under Security) and press **Connect**. The server lists your entities in a searchable list you can narrow by kind (lights, switches, sensors, scenes and so on); pick up to 60 and set their order with ↑ and ↓. Then the **Layout** (a **list** of loose items, or a **strip** with a tab per room), **Group by** (room, kind or nothing), **Show since when**, what **A click** does, where it opens, **Items to show** and **Refresh every** (15 seconds at least, 30 by default). Lights, switches, fans and `input_boolean` entities switch with one click and a scene or a script has a **Start** button; switching needs the write token, like the other actions. A lock, a cover or a door is shown and never operated. The token stays on the server.

**Beszel**: fill in the hub's address (`http://beszel.local:8090`), and the **Email** and **Password** of a Beszel user who can see the systems; a read-only user is enough. Press **Connect**: nextDash signs in itself and says *Connected to Beszel* with how many systems it found, then lists them. **Beszel systems**, **Beszel attention** and **Beszel storage** take **Systems** as boxes to tick (all ticked means every system, including one added to the hub later), and **Beszel system** takes one **System**. Then **Figures to show** (Processor, Memory, Disk and Temperature to start with, plus Graphics card, Network and Load; a figure the agent does not report is left out, never shown as zero), **Order** for Beszel systems (**By name**, **Busiest first** or **Trouble first**), **Leave out paused systems**, what **A click** does (open the system in Beszel, or show its details here first), where it opens, **Items to show** and **Refresh every** (30 seconds at least, a minute by default, since Beszel measures once a minute). The four tiles on one page ask the hub once per refresh, not four times. The password stays on the server, and nextDash signs in again when the session runs out. A hub that does not answer says *could not be reached*; a refused password says so on the tile.

<img src="screenshots/manual.md/15-notes.jpg" alt="The Notes tile: a short checklist with two items ticked and struck through, and Edit and Open large" width="380" align="left">

**Notes**: headings (`#` to `###`), bullet and numbered lists, quotes, tables, code blocks, **bold**, *italic*, `code` and links are drawn as such; a line that starts with `[ ]` is a checkbox, and ticking it on the tile saves at once. **Edit** opens a plain editor (`Ctrl/Cmd + Enter` saves, `Esc` cancels); typing `/` there offers commands: `/date`, `/time`, `/uuid`, `/upper`, `/lower`, `/title`, `/todo`, `/h1`, `/code` and `/table`. **Open large** shows the text beside a preview with a toolbar (heading, bold, italic, code, link, list, task, quote, table, and `/` for the commands). A tile drawn wide adds the length and how many tasks are done. **Config → Behavior → General → Notes widget → Notes are processed** chooses where the Markdown and the commands are worked out: **On the server** (the default) or **In the browser**, which needs no request while you type. If the server cannot be reached, the tile shows the plain text.

<a id="164-system-widgets-and-what-they-need"></a>

### 16.4 System widgets and what they need

Processor, Memory, Disks, Containers and Container list report on the machine nextDash runs on. The Containers view shares the same connection. The Glances widget is not one of them: it needs a Glances 4 server and its address in Config → Glances, not the Docker socket ([§16A.2](#16a2-what-it-needs)). Running the binary directly needs no setup. In a container:

<p align="center"><img src="screenshots/manual.md/15-system.jpg" alt="The Processor, Memory and Disks tiles side by side: 14 % in use, 11.4 of 32.0 GiB in use, and 5.1 TiB free of 13.7 TiB over the array and the cache" width="860"></p>
<p align="center"><sub>Processor, Memory and Disks.</sub></p>

**Processor and Memory** usually work as they are, because `/proc` is not namespaced. Mount it only to be explicit:

```yaml
volumes:
  - /proc:/host/proc:ro
environment:
  - NEXTDASH_HOST_PROC=/host/proc
```

**Disks** need a mount. Mount the disks under a prefix, keeping their names, and point `NEXTDASH_HOST_ROOT` at the prefix:

```yaml
volumes:
  - /mnt:/host/root/mnt:ro,rslave        # Unraid, most Linux
  # - /volume1:/host/root/volume1:ro,rslave   # Synology, QNAP
  # - /:/host/root:ro,rslave                  # everything
environment:
  - NEXTDASH_HOST_ROOT=/host/root
```

Name the disks in the widget as the machine knows them: `/mnt/user`, `/volume1`. Mounted, readable disks are offered under the field.

**Containers** need the Docker socket, for the widget and the Containers view alike. Read-only still exposes the daemon's whole read API: every container, image, environment and mount. Use a socket proxy if that is too much.

```yaml
volumes:
  - /var/run/docker.sock:/var/run/docker.sock:ro
environment:
  - NEXTDASH_DOCKER_SOCKET=/var/run/docker.sock
```

A read-only mount is enough to look. Starting, stopping, updating and removing containers from the Containers view needs a writable socket and `NEXTDASH_DOCKER_CONTROL=1`. `:ro` on the mount does not stop the daemon's API from accepting writes on a socket that is otherwise reachable, so treat a writable socket as root on the host regardless of the mount flag. On Docker Desktop the socket is `root:root`, so the container may also need `NEXTDASH_RUN_AS_ROOT=1` to reach it.

| Variable | Needed for |
|---|---|
| `NEXTDASH_HOST_PROC` | Processor, Memory (optional; default `/proc`) |
| `NEXTDASH_HOST_ROOT` | Disks (required) |
| `NEXTDASH_DOCKER_SOCKET` | Containers widget and view (required; unset hides both) |
| `NEXTDASH_DOCKER_CONTROL` | Containers view: start, stop, pause, restart, update and remove (`1`; needs a writable socket) |
| `NEXTDASH_COMPOSE_MAP` | Containers view: a stack's compose files, to read, edit and run ([§15.12](#1512-compose-stacks)) |

**On Unraid** these are rows in the container template (Docker → nextDash → Edit):

| Config Type | Name | Container Path / Key | Host Path / Value | Access Mode |
|---|---|---|---|---|
| Path | Host proc | `/host/proc` | `/proc` | Read Only |
| Path | Host disks | `/host/root/mnt` | `/mnt` | Read Only |
| Path | Docker socket | `/var/run/docker.sock` | `/var/run/docker.sock` | Read Only |
| Variable | Host proc | `NEXTDASH_HOST_PROC` | `/host/proc` | — |
| Variable | Host root | `NEXTDASH_HOST_ROOT` | `/host/root` | — |
| Variable | Docker socket | `NEXTDASH_DOCKER_SOCKET` | `/var/run/docker.sock` | — |

Then name `/mnt/user` and `/mnt/cache` in the Disks widget. A user share reports the pool total; `/mnt/diskN` reports one disk. Mount `/` instead of `/mnt` to reach disks outside the array.

**Good to know.** A source that is not mounted says so on the tile. The processor figure appears from the second reading on. Each widget has its own refresh interval with a sensible minimum. On Docker Desktop for Mac or Windows the figures describe Docker's Linux VM, not your computer.

<a id="165-the-custom-widget"></a>

### 16.5 The Custom widget

The Custom widget reads figures from any service that answers with JSON: the queue in Sonarr, blocked queries in Pi-hole, a sensor in Home Assistant, or something you run yourself. It only reads. Your server makes the request, so a key never reaches the browser, and a machine on your network is reachable as long as **Allow localhost & private-network bookmarks** is on ([§24.3](#243-local-addresses-and-outgoing-requests)), which it is by default.

Start from one of the 42 presets ([Presets](#custom-widget-presets)) or from an empty widget. The parts, in the order you meet them:

- [Step by step](#custom-widget-step-by-step): from an empty widget to a working tile.
- [Sign-in](#custom-widget-sign-in): the ways to prove who you are to a service.
- [Paths and shapes](#custom-widget-paths): how a figure is found in the answer and how it is written.
- [Presets](#custom-widget-presets): every service that comes filled in.
- [When it shows nothing](#custom-widget-troubleshooting): what each message means.

<a id="custom-widget-step-by-step"></a>

#### 🪜 Step by step

1. Open **Config → Widgets** and press **Add widget**. Choose **Custom**, under *And anything else: the Custom widget*. The widget lands at the end of the page with its settings open.
2. Under **Start from a service**, pick one in **Service**, or leave it empty for a service that is not in the list. A preset fills in the address, the figures, the sign-in type and the refresh interval, and a notice says what is still left to do. See [Presets](#custom-widget-presets).
3. Under **Where to read from**, type the **Address to read**. If a preset put a sample address there (`*.local`), replace the host and leave the path. A word such as `YOUR_NODE` in the address or the figures is a placeholder for something of your own; the panel says which. **How to ask** is `GET`, or `POST` for the few services that only answer that. Nothing is sent with either.
4. Still there, **Refresh every (seconds)** takes 30 seconds to 24 hours; empty means five minutes. **List from (path, optional)** points at an array to show as rows instead of figures, up to twenty.
5. **Sign in with** picks how nextDash proves itself: nothing, an API key, a username and password, or a sign-in nextDash keeps. Paste the key or type the password; a saved one shows as *Set*, and the eye button reveals it. See [Sign-in](#custom-widget-sign-in).
6. Under **Figures to read**, press **Add a figure** for each reading, up to eight. Each row has a **Path**, a **Label**, **Show as**, **Decimals** and a **Size**. A preset has already filled these in. See [Paths and shapes](#custom-widget-paths).
7. Under **Try it**, press **Ask now**. nextDash makes the request with what is in the panel right now (including a key you only just typed) and shows three things: **What came back** (with a **Find a key…** search box), **What the tile would show**, and the request's method, host, status, time, size and whether a sign-in was sent. Nothing is saved by asking.
8. Read the **Found** column. Each row shows what its path read, or *not found*. Fix a path, press **Ask now** again, and repeat until every row reads what you expect. **Keep watching** repeats the request every 5, 10, 30 or 60 seconds for up to five minutes, which helps when you are watching a figure move.
9. Under **On the dashboard**, choose the **Width** (one column or two). Press **Save changes**. Until you do, the tile does not change.

<p align="center">
  <img src="screenshots/manual.md/15-custom-widget.jpg" alt="The Custom widget editor after Ask now: the figures to read with the Found column filled in, and below it what the tile would show and the answer that came back" width="860">
</p>
<p align="center"><sub>The Custom widget editor after <b>Ask now</b>: each figure shows what its path read, and the answer is below.</sub></p>

**Refresh now.** Right-click the tile's title to skip the cache. It needs the write token if the install has one.

**Shared by everyone.** One answer is kept for everyone looking at the dashboard, and the tile refreshes itself on its interval while the tab is visible. A failed request is remembered for 30 seconds, so a service that is down is not asked again by every open dashboard in between.

<a id="custom-widget-sign-in"></a>

#### 🔑 Sign-in

**Sign in with** offers up to six choices, depending on the widget:

- **Nothing — ask anonymously**: for a service that answers without a credential.
- **An API key**: a **Header** name and the **API key**. When the header is `Authorization`, most services want a word before the token (`Bearer `, `Token `); a preset starts the box with that word, and you paste the token after it.
- **A key in the address**: for services that take their key as a parameter (SABnzbd, Plex, LazyLibrarian, Mylar3). The stored address keeps a `YOUR_KEY` placeholder, and nextDash puts the key in on each request, so it stays out of the widget's file. It is offered once a preset has chosen it.
- **A sign-in that nextDash keeps**: you give the username and password (a service that signs in with a password alone, such as Pi-hole v6 or Duplicati, asks for no username) and nextDash signs in itself, keeps the session or token, and signs in again when it expires. This is how qBittorrent (login), Nginx Proxy Manager, Pi-hole v6, Duplicati and Beszel work. It is offered once a preset has chosen it.
- **A username and password**: plain basic sign-in, sent with every request.
- **A sign-in saved elsewhere**: appears once a sign-in is already stored, by another widget for instance, so you pick it instead of typing it again. Health checks can use the same stored sign-ins ([§12.1](#121-availability-modes)).

Secrets are stored in their own file, readable only by the account nextDash runs as, and left out of backups unless you include stored tokens ([§20.1](#201-backups-data)); the widget itself keeps only a reference. A sign-in is not sent along when the service redirects the request to a different host.

<a id="custom-widget-paths"></a>

#### 🧭 Paths and shapes

A **path** names one value in the answer. Dots walk into objects, `[0]` picks a list entry by position, and the figure is shown the way **Show as** says.

Take this answer, from a made-up service:

```json
{
  "server": {
    "name": "nas",
    "cpu": 0.43,
    "disk": [ { "used": 412000000000 }, { "used": 98000000000 } ]
  },
  "jobs": [
    { "name": "backup", "state": "ok" },
    { "name": "sync",   "state": "failed" },
    { "name": "scrub",  "state": "failed" }
  ]
}
```

| Path | Gives | What it does |
|---|---|---|
| `server.name` | `nas` | Walks into objects. |
| `server.disk[0].used` | `412000000000` | `[0]` is the first entry of a list. |
| `server.disk[-1].used` | `98000000000` | A negative position counts from the end: `[-1]` is the last. |
| `jobs[-1].name` | `scrub` | The last entry, which is where a growing list keeps the newest. |
| `jobs#` | `3` | A `#` at the end counts: the length of a list (or the number of keys of an object). |
| `jobs[state=failed]#` | `2` | A `[key=value]` filter followed by `#` counts the entries that match. |
| `jobs[state=failed].name` | `sync` | Without `#`, a filter picks the first entry that matches. |
| `jobs.sync.state` | `failed` | A name against a list finds the entry that calls itself that (by its `entity_id`, `id`, `name`, `key` or `slug`). |
| `server.gpu` | *not found* | Not in the answer: the **Found** column says so, and the tile shows a dash, not a zero. |

<p align="center"><img src="screenshots/manual.md/15-custom-widget-flow.svg" alt="The nextDash server asks a service for its JSON answer on a refresh interval, keeping your key on the server. A path picks one value out of the answer: server.cpu reads 0.43, shown as 43 percent, and jobs[state=failed]# counts the failed jobs and gives 2. Those two values become the rows of the tile on the dashboard. The highlights light up one after the other, from the request to the tile" width="720"></p>
<p align="center"><sub>From request to tile: the server asks, a path picks a value, Show as writes it.</sub></p>

Some services answer with a list at the top, and Home Assistant answers with every sensor in one:

```json
[
  { "entity_id": "sensor.p1_meter", "state": "431", "attributes": { "friendly_name": "P1 meter" } },
  { "entity_id": "sensor.boiler",   "state": "58.2" }
]
```

| Path | Gives | What it does |
|---|---|---|
| `[entity_id=sensor.p1_meter].state` | `431` | The explicit form: the entry whose `entity_id` is that, then its `state`. |
| `sensor.p1_meter` | `431` | The short form. A dotted name is read as one entry, and on its own it gives its `state`. |
| `sensor.p1_meter.attributes.friendly_name` | `P1 meter` | Anything after the name is walked into the entry. |
| `[1].state` | `58.2` | A position at the top of the answer. It moves when a device is added, so a name is safer. |
| `#` | `2` | The number of entries in the answer. |

A path names exactly one value: the first match wins, nothing fans out, and there is no arithmetic: no adding, no dividing, no "free space as a share". A path is at most 200 characters, a label at most 60.

**Show as** chooses how the value is written:

| Show as | Reads | Looks like |
|---|---|---|
| Count | A number, rounded to whole, thousands apart | `1 049 808` |
| Size | Bytes | `130.8 MB` |
| Data size | A number counted in the unit you pick under **Counted in** (Bytes, KB, MB, GB, TB), for services that already did the arithmetic | `3342.67` counted in GB shows `3.3 TB` |
| Speed | Bits per second | `1.046 Gbps` |
| Power | Watts | `4.5 kW`, `-1.1 kW` |
| Temperature | A number, with the weather unit's suffix; it is not converted | `21.5 °C` |
| Percentage (0–100) | A number already on a 0–100 scale | `43.7%` |
| Percentage from a share (0–1) | A number on a 0–1 scale | `0.43` shows `43%` |
| Duration | Seconds | `3h`, `5d`: the largest whole unit |
| Milliseconds | **Seconds**, written as milliseconds | `0.0052` shows `5` |
| Time ago | A date or a Unix time | `3h` |
| Text | Whatever is there, cut at 120 characters | `ok` |

Sizes step by 1024, speeds and power by 1000. A field saved before the two percentage choices existed may still say *Percentage (guessed)*, which reads 0 to 1 as a share; it stays until you change it. A value that is not a number is shown as text.

**Decimals** is *Auto* or 0 to 3, and works on every number, also on one a service sends as text, such as `"0.00"`. For *Data size* the box turns into **Counted in**; *Duration* and *Time ago* have no decimals.

**Size** is how the figure is drawn: *Normal*, *Large* (the one that matters), *Small* (context), or *Bar*, a filled bar, offered only for a percentage. Presets choose the sizes for you, including whether a full bar is good news or bad.

<a id="custom-widget-presets"></a>

#### 📚 Presets

**42 presets come filled in**, for 41 services, because qBittorrent has two: one for its sign-in, one for the API key of version 5.2 and later. They are in five groups, in the order the **Service** list offers them. Every preset puts in:

- a sample address and the path the service answers on;
- the figures worth reading, with labels and sizes;
- the sign-in type, with the word before a token where the header wants one (`Bearer `, `Token `, `PVEAPIToken=`);
- the refresh interval, five minutes unless the service moves faster or slower;
- a notice that says where to find the key.

If the widget already has an address, the host you typed is kept and only the path is replaced, so moving a tile from Sonarr to Radarr on the same machine is one choice. Everything stays editable afterwards. A `YOUR_…` word in an address or a figure is a placeholder for something of your own.

Under **Reads** are the figures' labels, in order; **Sign-in** is what to choose under **Sign in with**.

<details>
<summary><b>Media &amp; downloads</b> (21 presets)</summary>

| Service | Sample address | Reads | Sign-in | Where the key is |
|---|---|---|---|---|
| Sonarr | `http://sonarr.local:8989` + `/api/v3/queue/status` | in queue · matched · unknown | API key, header `X-Api-Key` | Settings → General → API Key. |
| Radarr | `http://radarr.local:7878` + `/api/v3/queue/status` | in queue · matched · unknown | API key, header `X-Api-Key` | Settings → General → API Key. |
| Lidarr | `http://lidarr.local:8686` + `/api/v1/queue/status` | in queue · matched | API key, header `X-Api-Key` | Settings → General → API Key. |
| Prowlarr | `http://prowlarr.local:9696` + `/api/v1/system/status` | version · up since | API key, header `X-Api-Key` | Settings → General → API Key. |
| Bazarr | `http://bazarr.local:6767` + `/api/badges` | episodes wanted · movies wanted · throttled | API key, header `X-API-KEY` | Settings → General → API Key. |
| Seerr (Overseerr / Jellyseerr) | `http://seerr.local:5055` + `/api/v1/request/count` | pending · processing · available · requests | API key, header `X-Api-Key` | Settings → General → API Key. |
| Tautulli | `http://tautulli.local:8181` + `/api/v2?cmd=get_activity` | streams · transcoding · kbps · kbps remote | API key, header `X-Api-Key` | Settings → Web Interface → API key. |
| Jellyfin / Emby | `http://jellyfin.local:8096` + `/Items/Counts` | films · series · episodes | API key, header `X-Emby-Token` | Dashboard → API Keys. |
| Plex | `http://plex.local:32400` + `/status/sessions` | streams now | Key in the address (`X-Plex-Token`) | The `X-Plex-Token` from any Plex URL. Plex answers XML unless asked otherwise, so nextDash sends the `Accept` header for you. |
| Immich | `http://immich.local:2283` + `/api/server/statistics` | photos · videos · stored | API key, header `x-api-key` | Account Settings → API Keys. The statistics are an admin's: the key must belong to an admin and include the `server.statistics` permission. |
| qBittorrent (login) | `http://qbittorrent.local:8080` + `/api/v2/transfer/info` | down/s · up/s · downloaded | Session: username and password, signed in by nextDash | The username and password you sign in to the Web UI with. |
| qBittorrent (5.2+, API key) | `http://qbittorrent.local:8080` + `/api/v2/transfer/info` | down/s · up/s · connection | API key, header `Authorization` (`Bearer <key>`) | Tools → Options → Web UI → API key. On an older version, choose qBittorrent (login). |
| SABnzbd | `http://sabnzbd.local:8080` + `/api?mode=queue&output=json` | in queue · speed · MB left · time left | Key in the address (`apikey`) | Config → General → API Key. |
| NZBGet | `http://nzbget.local:6789` + `/jsonrpc/status` | down/s · MB left | Username and password | The control username and password. Works with the maintained nzbgetcom/nzbget as well as the original. |
| Whisparr | `http://whisparr.local:6969` + `/api/v3/queue/status` | in queue · matched | API key, header `X-Api-Key` | Settings → General → API Key. |
| LazyLibrarian | `http://lazylibrarian.local:5299` + `/api?cmd=showStats&json=1` | books · wanted · authors | Key in the address (`apikey`) | Config → Interface → API key (the read-only one is enough), with the API switched on. |
| NZBHydra2 | `http://nzbhydra.local:5076` + `/externalapi/v1/history/downloads?limit=1` | downloads · last grab | API key, header `X-Api-Key` | Config → Main → API key. A wrong key answers 404, not 401. |
| Komga | `http://komga.local:25600` + `/api/v1/series?size=1` | series | API key, header `X-API-Key` | Account settings → API keys. |
| PhotoPrism | `http://photoprism.local:2342` + `/api/v1/config` | photos · videos · to review | API key, header `Authorization` (`Bearer <key>`) | An app password (Settings → Account → Apps and Devices). If every figure reads 0, the password was not accepted: PhotoPrism then answers with its public settings. |
| Jellystat | `http://jellystat.local:3000` + `/stats/getPlaybackActivity?size=1` | plays logged · last played · played | API key, header `x-api-token` | Settings → API Keys. Counts the plays Jellystat has logged. |
| Mylar3 | `http://mylar.local:8090` + `/api?cmd=getIndex` | series | Key in the address (`apikey`) | Settings → Web Interface → API key, with the API switched on. |

</details>

<details>
<summary><b>Network</b> (6 presets)</summary>

| Service | Sample address | Reads | Sign-in | Where the key is |
|---|---|---|---|---|
| Pi-hole (v6) | `http://pi.hole` + `/api/stats/summary` | queries · blocked · blocked % · on the list | Session: password only, signed in by nextDash | The web interface password, or an app password from Settings → Web interface / API. |
| AdGuard Home | `http://adguard.local:3000` + `/control/stats` | queries · blocked · avg ms | Username and password | The web interface username and password. |
| Traefik | `http://traefik.local:8080` + `/api/overview` | routers · services · router errors · middlewares | None | No credential when the API is exposed on the internal network. |
| Speedtest Tracker | `http://speedtest.local:8080` + `/api/v1/results/latest` | down · up · ping ms · healthy · last test | API key, header `Authorization` (`Bearer <key>`) | An API token with the `results:read` ability. |
| Nginx Proxy Manager | `http://npm.local:81` + `/api/reports/hosts` | proxy hosts · redirects · 404 hosts | Session: email address and password, signed in by nextDash | The email address and password you sign in with. An account with two-factor sign-in cannot be used here. |
| Tailscale | `https://api.tailscale.com` + `/api/v2/tailnet/-/devices` | devices · need an update | API key, header `Authorization` (`Bearer <key>`) | An API access token from the admin console (Settings → Keys). These tokens expire after at most 90 days. |

</details>

<details>
<summary><b>System</b> (4 presets)</summary>

| Service | Sample address | Reads | Sign-in | Where the key is |
|---|---|---|---|---|
| Proxmox VE | `https://proxmox.local:8006` + `/api2/json/nodes/YOUR_NODE/status` | uptime · cpu · ram used | API key, header `Authorization` (`PVEAPIToken=<key>`) | An API token. Replace `YOUR_NODE` in the address with your node's name. It is in the left-hand tree of the Proxmox web interface. |
| Glances | `http://glances.local:61208` + `/api/4/quicklook` | cpu · memory · swap · load | None | No credential unless the web server was started with a password; then choose basic auth under Sign-in. Or use the dedicated **Glances** widget ([§16A.7](#16a7-the-widget)), which reads nextDash's own record. |
| Syncthing | `http://syncthing.local:8384` + `/rest/db/completion` | in sync · to sync · to transfer | API key, header `X-API-Key` | Actions → Settings → API Key. |
| Duplicati | `http://duplicati.local:8200` + `/api/v1/serverstate` | state · status · error | Session: password only, signed in by nextDash | The password of the Duplicati web interface. |

</details>

<details>
<summary><b>Monitoring</b> (6 presets)</summary>

| Service | Sample address | Reads | Sign-in | Where the key is |
|---|---|---|---|---|
| Beszel | `http://beszel.local:8090` + `/api/collections/systems/records?perPage=200` | systems · down · paused | Session: email address and password, signed in by nextDash | The email address and password of a Beszel user (a read-only one is enough) that can see the systems. |
| Netdata | `http://netdata.local:19999` + `/api/v1/info` | critical · warning · version | None | No credential on a default agent. |
| Gatus | `http://gatus.local:8080` + `/api/v1/endpoints/statuses?pageSize=1` | down · endpoints | None | No credential unless Gatus is set up with basic security; then choose basic auth under Sign-in. |
| Uptime Kuma | `http://uptime-kuma.local:3001` + `/api/status-page/heartbeat/YOUR_SLUG` | monitors | None | Reads a published status page, without a credential. Replace `YOUR_SLUG` in the address with its slug. One monitor's latest ping is `heartbeatList.<id>[-1].ping`, with the id from the monitor's own address. |
| Scrutiny | `http://scrutiny.local:8080` + `/api/summary` | drives · status · temp | None | No credential on a default install. Replace `YOUR_WWN` in the figures with a drive's WWN, shown on its detail page (0x…). |
| Healthchecks | `https://healthchecks.io` + `/badge/YOUR_BADGE` | status · down · late · checks | None | Paste the JSON badge address (the `json3` one, from Settings → Badges) into the address in place of the sample. The address itself is the key. |

</details>

<details>
<summary><b>Apps</b> (5 presets)</summary>

| Service | Sample address | Reads | Sign-in | Where the key is |
|---|---|---|---|---|
| Nextcloud | `https://nextcloud.local` + `/ocs/v2.php/apps/serverinfo/api/v1/info?format=json` | files · users · active today · free | API key, header `NC-Token`, plus `OCS-APIRequest` that nextDash adds | The token from Administration settings → System (Monitoring). |
| Paperless-ngx | `http://paperless.local:8000` + `/api/statistics/` | documents · in the inbox · characters · tags | API key, header `Authorization` (`Token <key>`) | An API token. |
| Home Assistant | `http://homeassistant.local:8123` + `/api/states` | now · sensor · updated | API key, header `Authorization` (`Bearer <key>`) | A long-lived access token from your profile page. Then replace `YOUR_SENSOR` in each figure with an entity of your own (Developer tools → States lists them). |
| Grafana | `http://grafana.local:3000` + `/api/health` | database · version | None | The health route answers without a credential. |
| ntfy | `http://ntfy.local:8080` + `/v1/stats` | messages · per second | None | The stats route answers without a credential. |

</details>

**Retired.** Three presets are no longer offered because the service or its API is gone: Readarr, Pi-hole v5 and TrueNAS. A widget that was started from one keeps working and still shows its choice, but a new widget cannot pick it, and they are not part of the 42.

Every preset above is tested against a recorded answer of its service, through the same request, sign-in, path and formatting that **Ask now** uses: a figure that reads nothing fails the test. A service that changes its API is one line in the preset, so when a figure suddenly reads a dash, look at **What came back** first.

<details>
<summary>📷 Screenshot: Start from a service, after choosing Sonarr</summary>

<p align="center"><img src="screenshots/manual.md/15-custom-widget-presets.jpg" alt="The Start from a service section of the Custom widget after choosing Sonarr: the address, figures and sign-in are filled in" width="860"></p>

</details>

<a id="custom-widget-troubleshooting"></a>

#### 🩺 When it shows nothing

Press **Ask now** first. It shows the status and the answer, which usually explain the problem.

- **The figure reads a dash and *Found* says *not found*.** The path does not match the answer. Paths are case-sensitive. Search **What came back** for the value you want and copy its path; a service that renamed a field after an update shows up this way. A path that stops matching is marked, never shown as zero.
- **The status is 401 or 403, or the tile says the service answered with an error.** The sign-in was refused. Check the key, the header name and the word before the token (`Bearer `, `Token `). **Ask now** says whether a sign-in was sent at all; if it did not, nothing is chosen under **Sign in with**. A few services answer a wrong key differently: NZBHydra2 with 404, PhotoPrism with its public settings, so every figure reads 0.
- **"That address is not allowed."** The address is private and **Allow localhost & private-network bookmarks** is off, or it is not an `http`/`https` address. See [§24.3](#243-local-addresses-and-outgoing-requests).
- **"No answer from that address."** Nothing answered within eight seconds, or the host could not be reached. Remember it is your server that asks, not your browser: in Docker, `localhost` is the container itself, so use the machine's address.
- **"That address answered with a web page, not JSON."** The address names a web interface, often the host with no path. Add the path of the service's API; a preset does this for you.
- **"That answer is not JSON."** or **"…answered with … not JSON."** The service sent XML, plain text or something else. An answer is also read only up to one megabyte; a bigger one is cut off and no longer parses, so point at a smaller endpoint, as the NZBHydra2, Komga, Jellystat and Gatus presets do with `?limit=1`, `?size=1` or `?pageSize=1`.
- **"Could not sign in to that service."** The username and password were refused. A two-factor account cannot be used (Nginx Proxy Manager says so in its notice).
- **"Nothing to show yet" or "no address yet".** The widget has no figure and no list, or no address. Add one and save.
- **The tile did not change.** Changes wait for **Save changes**.

**Limits.** Eight figures, or one list of up to twenty rows. An answer has eight seconds to arrive and is read up to one megabyte. Refresh every 30 seconds to 24 hours. There is no arithmetic, and a tile cannot change anything on the service.

<a id="166-unraid-widgets"></a>

### 16.6 Unraid widgets

Seven widgets read an Unraid server through its API: **Unraid**, **Unraid array**, **Parity**, **Shares**, **VMs**, **UPS** and **Unraid notifications**. They are read-only: nextDash never starts or stops anything on the server.

**A tour and a step.** The **Tour** button above the tabs of Config → Unraid plays a five-step tour ([§18.8](#config-tours)). On an Unraid server the Quick start guide adds a step, *Connect your Unraid server*, that opens this section.

**What they need.** Unraid 7.2, or an older Unraid with the Unraid Connect plugin, and an API key with the role **Viewer** (in Unraid: Settings → Management Access → API Keys). A key that can do more than read is accepted, but Config says Viewer is enough.

**One connection for all seven.** Config → Unraid holds it: the **Address**, the **API key** (a saved key shows as *Set*; the eye button reveals what you type), **Accept a self-signed certificate**, **Read this server** and **Send Unraid alerts through the alert channels**. When nextDash runs in a container, the Docker bridge gateway is suggested as the address. The address starts with `http://` or `https://`; one without is refused. **Test connection** names the server, its Unraid and API versions and what the key may read (*yes*, *not allowed* or *not in this version* per area). When the server answers but the key may not read its info, or its Unraid lacks what nextDash reads, the test says that rather than *The server did not answer*. A new address needs the key again: change the address without typing a key and the saved key is dropped. The key is stored apart in `data/unraid-secrets.json`, is never sent back to the browser, and travels in a backup only with **Tokens and passwords**.

**On the tile.** A widget has only how it draws: **Refresh every (seconds)** (30 at the least; one answer per area is shared by everyone viewing the dashboard), **Rows to show** where it lists (Shares, VMs, Unraid notifications), and **A click**: *Opens the page in Unraid* or *Does nothing*. An area the key may not read, or an Unraid version that lacks it, is named on the tile instead of showing zero; a server that stops answering keeps the last reading, with its age. Nothing is shown until the connection is saved.

**Alerts.** With **Send Unraid alerts through the alert channels** ticked, four things go through the channels that carry downtime and container alerts ([§12.4](#124-alerts)): Unraid's own ALERT notifications, the array stopping, a parity check that finished with errors, and a disk whose error count went up. The first look after a start only remembers what is there, and so does the first look after the address changes or **Read this server** or the alert switch is turned off and on again. Four or more at once become one message, *N Unraid alerts*.

**Local addresses.** The server is asked from nextDash, so a LAN address needs **Allow localhost & private-network bookmarks** (Behavior → General, on by default), the same rule as other outgoing requests ([§24.3](#243-local-addresses-and-outgoing-requests)). Unraid usually answers with a certificate of its own; tick **Accept a self-signed certificate** for that, or use an address with a certificate nextDash trusts.

<details>
<summary>📷 Screenshot: the Unraid widgets</summary>

<p align="center"><img src="screenshots/manual.md/15-unraid-widgets.jpg" alt="A page with Unraid widgets: Unraid, Unraid array, Parity, UPS, Shares and Unraid notifications" width="860"></p>

</details>

<details>
<summary>📷 Screenshot: Config → Unraid after Test connection</summary>

<p align="center"><img src="screenshots/manual.md/17-unraid.jpg" alt="Config, Unraid on its Connection tab: the connection panel with the address, a saved API key, its three switches and the answer to Test connection naming the server, its Unraid and API versions and yes for every area, then a Widgets panel with the seven kinds as chips, each with an Add button" width="860"></p>

</details>

<a id="167-the-garden"></a>

### 16.7 The Garden

Every bookmark on **Monitor** is a plant. It grows with each day without an outage, goes back a step when there is one, and droops while the service is down.

#### Why it is there

Monitoring mostly talks when something breaks. A service that has quietly run for three months looks the same in a list as one you added yesterday. The Garden shows the other half: what has been reliable, and for how long. One look tells you which services you can count on, which ones keep falling back, and which one is down now.

It is a view, not a second alarm. It sends no notifications, it changes nothing about the checks or the health score, and it makes no requests of its own: it reads the history the monitor already keeps.

#### What each state means

| | State | When | What you see | What it tells you |
|:---:|---|---|---|---|
| <img src="screenshots/manual.md/16-garden-seedling.svg" alt="Seedling: two small leaves in a pot" width="64"> | **Seedling** | The first days | Two small leaves in a pot | Nothing is known yet: it was added a short while ago, or it has had outages one after another. A new one says **New**, with its days |
| <img src="screenshots/manual.md/16-garden-young.svg" alt="Young: a short stem with a few leaves" width="64"> | **Young** | From 7 days of growth | A small plant | A week of growth behind it |
| <img src="screenshots/manual.md/16-garden-grown.svg" alt="Fully grown: a tall sunflower still in bud" width="64"> | **Fully grown** | From 30 days | The whole plant, not yet in flower | A month of growth: a service that normally just works |
| <img src="screenshots/manual.md/16-garden-bloom.svg" alt="In bloom: the sunflower in flower" width="64"> | **In bloom** | From 90 days | The plant in flower, or a tree in blossom | The top. As good as it gets, and as far back as the history goes, so the days read **90+** |
| <img src="screenshots/manual.md/16-garden-drooping.svg" alt="Drooping: the sunflower bent over and brown, with fallen petals" width="64"> | **Drooping** | While the service is down | A brown, bent plant, with how long it has been down | Look at this one now. It stands up again as soon as the service answers |

Drooping is not a step in the growth: a plant in any of the other four states can droop. Once the service is back, it shows the state it has left.

#### How it grows, and what an outage costs

- **A day counts once it is over**, and only days without an outage add growth.
- **An outage costs one stage.** The plant goes back to the start of the stage below: from in bloom to fully grown, from fully grown to young. It does not start over.
- **A long outage costs more.** Each further day that is down from start to end takes another stage. An outage that only runs past midnight is still one outage.
- **One failed check is not an outage**, unless it was the only check of that day. Two or more on the same day are.
- **When nextDash itself was off**, the days it missed are not held against the plant.
- **A bookmark with about 90 days of history** starts from full growth, and the outages in those days are taken off.

So the plant and the days under it can differ. The days count from the last outage; the growth remembers more. A service that was in bloom and had one outage 6 days ago says **6 days** and is still fully grown.

#### The kind of plant means nothing

There are five kinds: a tree, a sunflower, a cactus, a fern and a tulip. The kind follows from the address, so a service always has the same plant and you learn to recognise it. A cactus is no better or worse than a tulip.

<p align="center"><img src="screenshots/manual.md/16-garden-kinds.svg" alt="The five kinds side by side, all in bloom: a tree, a sunflower, a cactus, a fern and a tulip" width="530"></p>

#### Where you see it

| Place | What it shows |
|---|---|
| **The Garden widget** | A plant for each monitored bookmark, with its name and days. A click opens the bookmark in the Bookmarks view. Its settings, which tags and how many plants, are in [§16.1](#161-the-kinds) |
| **The list in the Bookmarks view** | A small plant at the end of the name. Point at it for the state and the days; click it for the Health tab |
| **The side panel** | The plant in the head, and large on the **Health** tab with a bar towards 7, 30 and 90 days |
| **The rail in the Bookmarks view** | The **Garden** group filters the list by state, and **Sort → Plant growth** orders it |

The round **i** on the widget, on the Health tab and beside the **Garden** heading in the rail opens a short version of this page. From the Health tab it starts with the plant you were looking at.

<details>
<summary>📷 Screenshot: the Garden widget</summary>

<p align="center"><img src="screenshots/manual.md/16-garden-widget.jpg" alt="The Garden widget with eleven plants, each with its name and days: some in bloom at 90+ days, others fully grown, young or a seedling, and one drooping with how long it has been down" width="420"></p>

</details>

<details>
<summary>📷 Screenshot: the plant on the Health tab</summary>

<p align="center"><img src="screenshots/manual.md/16-garden-health-tab.jpg" alt="The side panel on its Health tab: a fully grown plant, 29 days without an outage and 54 days to the next stage, a bar towards 7, 30 and 90 days, and the round i at the top right" width="384"></p>

</details>

#### Turning it on and off

- **A plant for a bookmark:** set its checking to **Monitor** ([§12](#12-checks-health)). Bookmarks on Periodic or without checking have no plant.
- **The widget:** a new install starts with one, and an existing dashboard gets one once, last on its first page. Delete it and it stays away; add it again under **Config → Widgets**.
- **The plants in the list and the Garden group:** Config → Bookmarks → View has a switch for each.

<sub>[↑ Contents](#table-of-contents)</sub>

---
<a id="16a-glances"></a>

## 16A. 📈 Glances

> [!NOTE]
> **In short:** the Glances page shows a machine as a Glances 4 server sees it (processor, memory, disks, processes, containers) and keeps a record of its own, with graphs, incidents and a forecast for filling disks. nextDash only reads. Set it up in Config → Glances.

The **Glances page** shows one machine at a time: how busy it is right now, what runs on it, and how it looked an hour, a day or a month ago. The figures come from a [Glances](https://nicolargo.github.io/glances/) server that runs on that machine; nextDash reads from it and never changes anything there. Because Glances itself forgets quickly, nextDash writes down what it reads and keeps thirty days of it, on the server, whether or not the page is open.

> [!IMPORTANT]
> It needs a Glances server that is already running. nextDash does not install or start one. See [§16A.2](#16a2-what-it-needs).

<p align="center">
  <img src="screenshots/manual.md/15a-glances-overview.jpg" alt="The Glances page on Overview: a status card with CPU, RAM and the fullest disk, a strip of three hosts, the machine and its uptime, four big figures for processor, memory, swap and load, and the load of each of eight cores" width="860">
</p>
<p align="center"><sub>The Glances page on Overview: the machine as it is now.</sub></p>

<a id="16a1-opening-it"></a>

### 16A.1 Opening it

Once it is set up, a **Glances** icon sits in the header before Config, with a small dot for how the machine is: green, yellow or red. Click it, press **`Shift + G`**, or open `/#glances`. **`:glances`** in the command palette opens the page too; `:glances processes` (or any section name) opens that section, and `:glances host <name>` another host. Until Glances is switched on in Config, there is no icon, the key does nothing, and nothing about Glances runs.

A page that is not set up yet says so, with a button to Config → Glances.

The head of the page has, from the left: the **Host** menu (with more than one host, [§16A.5](#16a5-several-hosts)), **Record every** and **Keep** ([§16A.4](#16a4-the-record)), **Tour**, an **ℹ** that explains the page, and the **connection switch**. The **ℹ** buttons beside each block explain it in a few lines and, for the cryptic ones, link to a longer explanation. The card at the top left sums the machine up: **Status**, **CPU**, **RAM**, **Fullest disk**, **Hottest sensor** and **Alerts**.

<a id="16a2-what-it-needs"></a>

### 16A.2 What it needs

| What | Why |
|---|---|
| A **Glances 4** server, run in web mode (`glances -w`, or the Glances container, which serves on port `61208`) | nextDash reads its JSON API under `/api/4`. Glances 3 answers differently and is refused: *This view needs Glances 4* |
| Its **address** in Config → Glances, for example `http://192.168.1.10:61208` | **Test connection** says what answered, or why not |
| **Allow localhost & private-network bookmarks** switched on in Config → Behavior | A machine on your own network is refused until it is. The error says so in words |
| The **write token**, if the install has one | Saving settings, the command line of a process, recording a process or container, deleting what was recorded, and the `:glances` commands that change something ask for it. Looking does not |

A **login** is only for a Glances server that has a password; the password is kept on the server and never sent back to the page. nextDash asks Glances only for what it shows: the sections in the menu are the ones the host can answer, so a host without the containers plugin has no Containers section.

<a id="16a3-the-sections"></a>

### 16A.3 The sections

The menu on the left has one section per screen. Each has a key:

| Section | Key | Shows |
|---|---|---|
| **Overview** | `o` | The whole machine at a glance: **Machine** and uptime, **Right now** (processor, memory, swap, load), the load of each core, temperatures, network, disk activity, disks, disk health (SMART), the busiest processes, containers and alerts |
| **Processes** | `p` | Every process, with search and sort |
| **Containers** | `c` | The containers Glances sees: status, uptime, CPU, RAM, disk and network |
| **Disks** | `d` | Usage by role (array, cache and pools, system) with when each is full, disk I/O, SMART and RAID |
| **Network** | `n` | Speed in and out per interface, connections and Wi-Fi |
| **Insights** | `i` | What nextDash works out itself, from its record |
| **History** | `h` | The graphs |
| **Alerts** | `a` | The alerts Glances itself raised, ongoing and recent |
| **Hosts** | `m` | Every host in one table; only with more than one host |

Which blocks the Overview draws is a choice in Config → Glances → Page (**Overview shows**). A block the host cannot fill is left out. Colour follows two lines, **Yellow from** and **Red from**, which Config sets for the processor, memory, swap, disks and temperature; a sensor that reports limits of its own uses those. They colour the page, the dot on the icon and the incidents. Temperatures are written in the weather's unit: with Fahrenheit picked in Appearance → Date & weather, the page shows °F, while the temperature lines in Config stay in Celsius.

**Processes** has a search bar (`/`), and a click on a heading sorts by it. A row opens a side panel with two tabs:

- **Overview**: its details (PID, user, status, threads, CPU, memory, resident and virtual size, CPU time), and its **Command line**. The command line is read on request and behind the write token, since it can hold a secret.
- **History**: its graph, recorded only when you switch **Record history** on. Reading every process and container costs the host some processor. At most **fifteen** at a time. All processes with one name are recorded together. **Stop recording history** turns it off.

The **⋯** in the panel's head copies the name or the PID, and for a container shows it in the Glances list or **Open in Containers** ([§16A.6](#16a6-the-docker-host)).

<p align="center">
  <img src="screenshots/manual.md/15a-glances-processes.jpg" alt="The Glances page on Processes: twelve processes sorted by CPU, immich-server and jellyfin on top, and the side panel of jellyfin on Overview with its details and a closed Command line" width="860">
</p>
<p align="center"><sub>Processes, with a side panel: its details here, its history one tab over.</sub></p>

**Containers** lists the containers Glances sees; a **↗** opens the same container in the Containers view when nextDash manages that machine's Docker ([§16A.6](#16a6-the-docker-host)). A container's side panel has the same two tabs.

**Insights** has a **Range** (24 hours, 7 or 30 days) and **Download CSV**, and answers in blocks. Each block has an **ⓘ** beside its title that says in two or three sentences what it shows. The blocks are:

- **Health**: a score out of 100, from how close each reading is to its red line, ongoing incidents and availability (85 and up is good);
- **Disks: when full**, a straight line through the last week of each disk's use;
- **Typical and peak**: average, median, 95th and 99th percentile;
- **Compared with before**: the average of each reading over the range, set against the same length of time right before it, with the change in percent; it needs twice the range of record;
- **Busy hours**: one square per hour of each day;
- **A typical day**: the average for each hour of the day, one bar per hour, with the highest hour on the right; it shows when the machine is busy or quiet;
- **Peaks and rhythm**: the busiest and the quietest hour of the day, and the moments a reading rose far above its usual level, with the busiest process or container of that moment when its history is recorded;
- **Load and cores**: the 1, 5 and 15 minute load against the number of cores the host reports, also on a machine with more than 32, and each core's average with its peak as a tick;
- **Memory and swap**: where the memory goes on average (in use, cache, free), how long the swap was in use, and who used the most memory;
- **Temperature per sensor**: every recorded sensor, hottest first, with the time it spent over the yellow line;
- **Disk space over time** and **Disk activity**: how much each disk filled up over the range, and what it read and wrote per second;
- **Network per day** and **Network per interface**: what the network carried, and the containers with the most traffic;
- **Availability**: a block per quarter of an hour, with the outages of the range counted underneath;
- **Incidents**: with a summary line per kind;
- **Who used the most**: over the processes and containers whose history you recorded.

A block with too little behind it is left out.

<p align="center">
  <img src="screenshots/manual.md/15a-glances-insights.jpg" alt="The Glances page on Insights: a health score of 84, good, a table of disks with when each is full, a table of typical and peak readings for memory and processor, and the start of Compared with before" width="860">
</p>
<p align="center"><sub>Insights: the health score, and the disk that is filling.</sub></p>

<p align="center">
  <img src="screenshots/manual.md/15a-glances-insights-more.jpg" alt="The Insights block A typical day: a row of 24 bars per hour for processor, memory and network, with the highest hour on the right and an ⓘ beside the title" width="860">
</p>
<p align="center"><sub>Further down: a typical day, with an ⓘ beside every title.</sub></p>

<a id="16a4-the-record"></a>

### 16A.4 The record, History and incidents

**Record every**, at the top of the page, picks how often nextDash reads the host: 2, 5, 10 or 30 seconds, 1, 5, 15 or 30 minutes, or an hour (30 seconds to start with). Longer asks the host less and fills the record more slowly; a very long pace leaves the short graphs empty. **Keep** picks how long it is kept: 7, 30 or 90 days. Recent minutes are kept as they were, a day is averaged, older is averaged more, so a month stays small. The record keeps going with the page closed. A host that did not answer leaves a gap, not a line down to zero.

**History** draws a graph per kind of reading: processor, memory (and swap), memory in parts, load, network, disk I/O, disk usage and temperatures. Each graph has its own range, from a minute up to the retention, and **`,`** and **`.`** make the one under the pointer shorter or longer.

- **Compare**: **Compare with** lays **Yesterday** or **Last week** behind today as a dashed line, where the record reaches back that far (yesterday for a range of a day or less, last week for a week or less).
- **Save image** keeps the graph as a PNG. It is made in the browser; nothing is sent anywhere.
- **Red bands** are incidents: moments a reading stayed past its red line for a few readings in a row. The processor, memory, swap, a disk, a temperature, or the host not answering each opens one, and each ends when the reading is back. A dashed line is a moment a container started again.

<p align="center">
  <img src="screenshots/manual.md/15a-glances-history.jpg" alt="The Glances page on History: four graphs, the processor with a red band where it passed its red line, memory, memory in parts and load, each with its own range and a Save image button" width="860">
</p>
<p align="center"><sub>History: a graph per reading, with its own range; the red band is an incident.</sub></p>

A click on a band opens the incident in a side panel: the graphs from before to after it, the containers and processes whose history is recorded beside them, and any container restarts. An incident on the processor names who was busiest at the time. **Insights** lists them all ([§16A.3](#16a3-the-sections)); they are kept for thirty days.

<details>
<summary>📷 Screenshot: an incident, in its side panel</summary>

<p align="center"><img src="screenshots/manual.md/15a-glances-incident.jpg" alt="The History page with the side panel of a processor incident: the processor, load and memory around the moment, each with its red band" width="860"></p>

</details>

**Processes and containers are recorded only when you ask**, from their side panels. **Config → Glances → Recording → Record the busiest by itself** can also record the 3 or 5 busiest by itself; the ones you chose stay recorded, and the host is then read on every beat.

<a id="16a5-several-hosts"></a>

### 16A.5 Several hosts

nextDash watches up to **five** machines. In Config → Glances there is a button per host, **Add a host** and **Remove this host…**; removing one deletes what was recorded about it. Each host has its own address, login, record, retention, incidents and notices. How the page looks and the yellow and red lines are shared.

With more than one host:

- the head of the page has a **Host** menu, and the address carries the choice: `/#glances/overview?host=nas`;
- the Overview starts with a strip with a chip for each host;
- the **Hosts** section (`m`) lists every host in one table: how it is, processor (with a small line of its last hour beside the meter), memory, the fullest disk and where it is mounted, temperature and when it was last read. It comes from the record, so it costs the hosts nothing. Trouble comes first: a host that stopped answering, then red, yellow and healthy ones, and last what is switched off or has no address. The headings sort, as in the other Glances tables. A click on a row opens that host; `:glances host <name>` does the same;
- a host without an address is a row that says so; the others keep working.

<p align="center">
  <img src="screenshots/manual.md/15a-glances-hosts.jpg" alt="The Hosts section of the Glances page: three hosts in one table with processor and its last hour as a small line, memory, fullest disk with its mount, temperature and last reading, the first one amber for its disk at 89 % on /mnt/media" width="860">
</p>
<p align="center"><sub>Hosts: three machines side by side.</sub></p>

<a id="16a6-the-docker-host"></a>

### 16A.6 The Docker host

When a Glances host runs on the same machine as the Docker host the Containers view manages ([§15](#15-containers)), their containers are the same ones. Config → Glances → Advanced has **Same machine as the Containers view**: **Auto** compares the host names, **Yes** and **No** decide by hand, and a line says what was detected and what matched (by id first, then by name or port). **What matched** lists the containers only one side knows. Only one host can be the Docker host; **Yes** on one releases the others.

The two views are then connected:

- a **↗** in the Glances Containers section opens the container in the Containers view, and the Containers side panel opens it back. It has a **From Glances** part with what Glances recorded about it;
- the moments a container restarted are marked on the Glances graphs;
- when the two are linked but not one container could be paired, Config → Glances → Advanced and the Containers view say why: the containers could not be read from Glances, they could not be read from Docker, or both lists have containers and none belong together (check that this Glances runs on the machine whose Docker the Containers view reads);
- **Use Glances for the CPU, memory and network in the Containers view** (on by default) lets the Containers view ask Glances once for every container instead of asking Docker for each. Containers Glances does not know, or does not give a core count for, are still read from Docker, and so is everything when Glances does not answer within a few seconds.

<a id="16a7-the-widget"></a>

### 16A.7 The widget

The **Glances** widget puts one host on the dashboard, from nextDash's own record, so it asks nothing of the host. It has two looks, chosen in its settings, with the host to show (*The first host* until you pick one) and how often it redraws:

| Look | Shows |
|---|---|
| **Three meters** | How the host is (*Healthy*, *Warning*, *Critical*), then processor, memory and the fullest disk as bars, amber and red by the lines in Config → Glances |
| **Processor graph** | The processor as a number, with its last hour behind it |

A click on **Open Glances ↗** opens the page on that host. A host that does not answer says so and since when, and never prints the figures it had before it went away; a host without an address, one that is not in Config any more, and no Glances at all each say so too ([§16.1](#161-the-kinds)).

<p align="center"><img src="screenshots/manual.md/15a-glances-widget.jpg" alt="Two Glances tiles beside the Processor and Memory tiles: homelab in Warning with three bars for processor, memory and the fullest disk, amber at 89 %, and vps, healthy, at 9 % with its last hour as a line" width="760"></p>
<p align="center"><sub>The Glances widget in both looks: three meters, and the processor graph.</sub></p>

<a id="16a8-notices"></a>

### 16A.8 Notices

Notices are **off until you switch them on**, one kind at a time, in Config → Glances → **Notices**, for each host: the host stops answering; the processor goes past its red line; memory or swap does; a disk does; a temperature does; and **A disk is on its way to full within a week**.

One notice goes out when an incident opens and one when it ends, not one per reading, and a reading that keeps swinging is announced at most once in ten minutes. They go to your alert channel ([§18.5](#monitoring)) and, with **Notify when a Glances host has an incident** switched on in Config → Monitoring, to browser notifications. Quiet hours hold them like the others.

The disk notice goes out once when the forecast says so, and again only after the disk has moved well away from it.

<a id="16a9-the-tour"></a>

### 16A.9 The tour

**Tour**, in the head of the page, plays a six-step walkthrough with moving drawings: the page at a glance, the keys, the side panel, the record, incidents, and several hosts and the Containers view. Finishing, skipping and `Esc` all count as seen. It also plays from the **Tour** button on Config → Glances, from the **Play the Glances tour** button in Config → Help → Glances, and from Config → Behavior → Privacy & sync → Onboarding ([§18.5](#185-behavior)).

<a id="16a10-config-glances"></a>

### 16A.10 Config → Glances

The top of the section is a bar with a button per host, **Add a host** and **Remove this host…**, and how that host is: *Connected*, *Not answering*, *Connection off* or *No address yet*. Below it, five tabs. Each panel carries a badge: **This host** for what belongs to the host chosen above, **All hosts** for what is shared.

| Tab | What lives there | Scope |
|---|---|---|
| **Connection** | **Show Glances in the navigation** (all hosts) · the **Connection to Glances** switch (the same one as on the page) · **Name** · **Address** · login · **Test connection**, **Open the Glances page**, **Remove the login** | This host |
| **Page** | **Refresh while the page is open** (1 s to 15 min) · **Overview shows** · **Yellow and red** per reading | All hosts |
| | **Which disks count**: a prefix to remove from every mount point (`/rootfs`, when Glances runs in a container) and mounts to hide, one per line. Docker storage, squashfs, tmpfs and the like are always hidden | All hosts |
| **Recording** | **Record the busiest by itself** (off, 3 or 5) · **Collected data**: how many series, points and incidents are held and since when, **Download as CSV**, **Delete collected data** | This host |
| **Notices** | One tick per kind of notice ([§16A.8](#16a8-notices)) | This host |
| **Advanced** | **Same machine as the Containers view**, **Use Glances for the CPU, memory and network in the Containers view** ([§16A.6](#16a6-the-docker-host)) | This host |
| | **Reset Glances…**: removes every host, the logins, the lines, every choice and everything recorded, and switches Glances off | All hosts |

Changes are saved as you make them, a moment after you stop; **Saved.** appears beside the bar. A change to the address or the login also tests the connection at once, so a wrong one is said so. **Refresh while the page is open** is how often an open page reads the host for the figures you see; how often the record is written is **Record every**, on the page.

<p align="center">
  <img src="screenshots/manual.md/15a-glances-config.jpg" alt="Config, Glances, Connection: a bar with three hosts, Add a host and Remove this host, five tabs, and the connection panel with the switches, the name, the address and the login fields" width="700">
</p>
<p align="center"><sub>Config → Glances: the host bar, five tabs, and the connection.</sub></p>

<a id="16a11-keys"></a>

### 16A.11 Keys

| Key | Action |
|---|---|
| `Shift + G` | Open the Glances page, from anywhere |
| `o` `p` `c` `d` `n` `i` `h` `a` | Overview, Processes, Containers, Disks, Network, Insights, History, Alerts |
| `m` | Hosts (with more than one host) |
| `[` / `]` | The previous or next section |
| `,` / `.` | On the graph under the pointer: a shorter or longer range |
| `r` | Read the host now |
| `/` | Search the processes |
| `Esc` | Close the side panel, then leave the view |

A legend along the foot of the page names them. The commands, behind `:`:

| Command | Does |
|---|---|
| `:glances` | Opens the page; `:glances processes` (or any section) opens one section |
| `:glances host <name>` | Looks at another host |
| `:glances record 10s` | Sets how often the host is recorded |
| `:glances pause` · `:glances resume` | Switches the connection off or on |
| `:glances track <name>` · `:glances untrack <name>` | Records or stops recording the history of a container or process |
| `:glances incidents` | Opens the incidents |
| `:glances config` | Opens Config → Glances |

The ones that change something need the write token.

<a id="16a12-troubleshooting"></a>

### 16A.12 When something is wrong

| You see | Why, and what to do |
|---|---|
| No Glances icon, and `Shift + G` does nothing | Glances is off. Switch **Show Glances in the navigation** on in Config → Glances |
| *Fill in the address first.* / *Glances could not be reached at that address.* | Nothing answers there. Check the address and the port (`61208`), and that `glances -w` runs |
| *That address is not allowed here.* | The address is on your own network. Switch on **Allow localhost & private-network bookmarks** in Config → Behavior |
| *Glances 4 is needed; this server answers like version 3.* | Update Glances on that machine |
| *Glances refused that login.* | The server has a password. Fill in the username and the password in Config → Glances |
| *Not allowed: the write token is missing or wrong.* | The setting, the command line or the recording asks for the write token, and this browser has none |
| *The connection is off. Showing the last data, from …* | The connection switch is off. The page and the record stay; switch it on again, on the page or in Config |
| *No answer from Glances just now. Showing the last data, from …* | The host stopped answering. The page keeps what it read last, and the record shows a gap |
| *Too many requests, retrying* | The host or a proxy in front of it limits requests. Lengthen **Refresh while the page is open** |
| A section is missing from the menu | The host does not run that Glances plugin; the menu lists only what it can answer |
| A graph says *Not enough data for this range yet* | The record has not reached that far back yet; it fills at the pace of **Record every** |
| *Nothing to show* on the Overview | Every block is switched off in Config → Glances → Page → **Overview shows** |
| No **Hosts** section, no Host menu | There is only one host |
| A process has no command line | It needs the write token, and a process can have ended since the list was read |

<sub>[↑ Contents](#table-of-contents)</sub>

<sub>[↑ Contents](#table-of-contents)</sub>

---
<a id="17-appearance"></a>

## 17. 🎨 Appearance

> [!NOTE]
> **In short:** Appearance changes how the dashboard looks: themes, background, surfaces, type, layout, rows, link previews, header and action bar. Pick, preview and apply, or build a theme of your own.

> [!TIP]
> The look changed in version 1.22: every material has a surface of its own, and every install that ran an earlier release moved onto Aurora Glass once. What changed, why, and how to get your old look back is in [§17A The new look](#17a-the-new-look).

**Config → Appearance** opens straight on its settings, on the tab you had open if that was in the last five minutes, and on **Theme** otherwise. Nine tabs in three labelled groups:

| Group | Tabs |
|---|---|
| **Look** | **Theme**, **Background**, **Surfaces** |
| **Bookmarks** | **Layout**, **Rows**, **Previews** |
| **Header & bars** | **Header**, **Action bar**, **Date & weather** |

Each group's label stands in front of its tabs. The strip is one line from about 1440 px wide; narrower, it wraps instead of scrolling: a group that does not fit moves to the next line whole, so every tab is on screen down to phone width. Every setting is on one of them, with a short line under each saying what it does. The old names still open the right tab: a link to `/#config/appearance/grid` lands on Layout, `…/look` on Theme, and `…/surface` on Surfaces. **Theme** was called *Theme & type* and **Previews** *Link previews*; their addresses did not change.

**Panels fold.** On every tab the first panel is open and the others fold to a header with one line of their current values, changed values first. Open or fold a panel by hand and it stays that way, per tab, in this browser. The filter, **Only changed**, **Find settings** and a link such as `/#config/appearance/rows/category-header` open the panel they land in; **Reset panel** in a folded header resets it without opening it. A tab with more than three panels lists them above the preview. Choosing one opens it and scrolls to it, and the panel in view is marked; under 900 px the list is left out.

**Label left, control right.** A setting's label and one-line explanation stand on the left and its control on the right, in one shared column. A longer explanation is cut with an ellipsis and stays whole in its tooltip and the ℹ. Under 600 px the control goes under its label.

**Chips.** A run of *Show the … button* switches is one row of chips: the action bar (eleven buttons), the header buttons, the category header extras, the row status and the date line. Each chip is still its own setting; the group has one **↺** for the chips that differ from the default and one **ℹ** that says what each chip does. The link preview fields and the Bookmarks view's columns and rail blocks use chips too.

**The preview.** Beside the settings stands a small drawing of your dashboard: header, grid, a few rows and the action dock. It follows every change as you make it, in your own theme and font, and marks the part the open tab is about: the grid on Grid, the rows on Rows, the header on Header, the clock on Date & weather, the buttons on Action bar. On a narrow window it moves above the settings.

<a id="171-themes"></a>

### 17.1 Themes

nextDash ships **223 theme families**, each with a light and a dark half, 446 themes in all. A fresh install starts on **Tarnished Brass**: dark, with Tarnished Brass (light) for auto dark mode. (Before v1.26.0 it started on Aurora Glass.) An install that already chose a theme keeps it. It is drawn in the **Signature** material style ([§17A](#17a-the-new-look)), with depth, glow and effects on **Follow the theme**, so the theme draws itself the way it was made; **↺** beside the theme picker comes back to it. The same goes for the room between categories and between columns and for the category header. Every install that ran an earlier release moved onto Aurora Glass once, on the light or dark half it was on; a dialog says so and offers the way back ([§17A.3](#17a3-everyone-gets-aurora-glass-and-the-way-back)).

**Theme** on the Theme tab lists every theme by name. Beside it:

- **The theme studio**: **Open theme studio** beside the theme picker, or **`Shift + A`** on the dashboard. It opens as a panel beside the dashboard, with tabs of its own ([see below](#the-theme-browser)); the first, **Themes**, has one card per family, with a light/dark switch and the line that says what the theme is like to sit in front of. At the top: a search box, the segments *All*, *Favourites*, *New*, *Light* and *Dark*, and **More filters**, which unfolds the **character chips** ([§17.2](#172-character)) and the **collection** chips. While it is folded, the filters that are on show as chips you can remove, and the button counts them. *Light* and *Dark* turn every card to that half; a card can still be switched by hand. Search matches a family's name, its character and the words of its line. The 25 newest families, the eight theme groups of v1.28.2, wear a **new** badge, and the **New** segment and searching `new` show only them. Themes of your own come first, under **Your themes**, with a **yours** badge (and **look** when they bring one along); a segment **Yours** shows only them, and searching `yours` finds them. A packaged theme you recoloured wears **recoloured**. A star keeps up to 24 families under *Favourites*. Pointing at a card previews that theme on the real dashboard; clicking one puts it on the page. A line above the grid names the theme in use, or, once you have picked another, which one is chosen and which stays until **Apply**. **Show** brings its card into view.
- **Collections**: the **Neutrals** collection holds eight grey bases on one lightness ladder (Neutral, Stone, Gray, Zinc, Slate, Chalk, Concrete and Black), each with a material and a backdrop of its own; **Accent of the neutrals** gives all eight one colour ([§17.3](#173-surfaces)). The **Looks** collection holds twenty-four colour-burst families, from Ember and Supernova to Holo, built around the burst, splash and leak backdrops ([§17.4](#174-type-and-background)). The **Classic** collection holds **ThinkDashboard Classic**, the theme of v1.0.0 with its colours and its grid of dots; the current ThinkDashboard is now **ThinkDashboard Modern**.
- **Theme groups** (**v1.28.2**): eight groups, 25 families in light and dark, built around an idea beyond colour. In the theme studio each group has its own chip in the Character row and a badge on its cards. They respect the **Rows** settings ([§17.6](#176-grid-and-rows)), stand still with reduced motion or with Effects off, and add no requests of their own.
  - **Stationery**: one bookmark per line, with room between the lines as the only separator: **Ledger** (cream paper, dotted leaders, numbered lines), **Swiss Poster** (grotesque type, a cobalt accent, a huge numeral and a heavy rule above each category), **Typewriter** (an index card with a punched edge and typed leaders) and **Zen** (a hanging scroll with the title as a red stamp).
  - **Living**: the theme answers to your data: **Tidewatch** (a waterline that follows the health of your services), **Daydrift** (a palette that moves through the day with a sun or moon on an arc) and **Skywatch** (the weather from the weather widget's cache, drawn in CSS, with the categories as window panes).
  - **Instrument**: the history is in the row: **Cockpit** (a wireframe HUD with corner brackets), **Oscilloscope** (a CRT screen per category with graticule and phosphor glow) and **Dive Computer** (a metal pill with a depth ruler and ring gauge). A row with a heartbeat history or a measured ping gets a trace and a bar; a row without either gets nothing.
  - **Tactile**: the row is a physical thing: **Label Maker** (laminated tape strips in five colours), **Keycap** (keys that sink when pressed) and **Rack Unit** (plates with screws and a status lamp).
  - **Spatial**: depth that shows without moving the mouse: **Diorama** (cut-paper sheets with a hard shadow), **Lightbox** (slide mounts with sprocket holes and a lamp under the cursor) and **Orbit** (star-field panels with planets on ring lines). Still on touch screens.
  - **Cartographic**: the page is a map: **Atlas** (pins with a grid coordinate, latitude and longitude ticks), **Nautical** (a sea chart with soundings and a compass rose) and **Subway Map** (a line colour per category, a station dot per bookmark, *delayed* and *out of service* tags from the row's status). The coordinates are decoration; shortcuts and search are unchanged.
  - **Riso**: a two-ink print: **Riso Pink-Blue** (blue ink with a hard pink shadow), **Riso Green-Orange** (a stamp look with a double outline) and **Mimeograph** (one faded purple ink, speckled).
  - **Legible**: accessibility as a style: **High Contrast Calm** (airport signage, black bands on light grey by day and yellow on black by night), **Low Vision Amber** (amber on black, dark amber on warm white) and **Colour-blind Safe** (a blue and orange pair and different shapes for different states). Rows are at least 44 px, status is a shape and a word, nothing animates, and text keeps at least **7:1** against its background.
  - **Hearing about them.** An install that was already in use sees the eight groups once, in a popover in the middle of the dashboard: a tab per group, a screenshot and a line for every theme, a Dark and Light switch, **Use this theme** on every card and **Open the theme studio** on the **New** themes. A fresh install does not see it. A row in the bell's **Tips** group (*Show the new themes*) opens it again, and one short tip a day follows for the themes that react to something: **Skywatch** (the weather), **Tidewatch** (the health of your services) and **Daydrift** (the time of day), each with **Use this theme** and **Open in the theme studio**. A theme you already wear gets no tip.
- **For Unraid users**: four themes after the Unraid webGUI, each in light and dark: **Unraid Black** (flat black panels, small uppercase labels, the orange of the logo), **Unraid Azure** (cool grey panels, steel-blue accent), **Unraid Ember** (that orange glowing out of black glass) and **Unraid Blaze** (the red end, hard-edged lacquer on deep crimson). All four draw card panels in the colours of a server, with a rack backdrop and terminal backdrops behind them, and a calmer band.
- **Holidays**: six seasonal themes, each in light and dark: **Christmas Classic**, **Northern Lights**, **Gingerbread Village**, **Snow Globe**, **Paper Advent** and **Nutcracker Theatre**. The first three draw a tree, a forest or a village with its lights behind the cards, with snow or sprinkles falling in front, and the category headers get snow caps or icing. **Snow Globe** puts the page inside a glass globe on a wooden base over a small town, the snow piles up on the top edge of each category, and switching page shakes the globe. **Paper Advent** is a cut-paper village lit from behind that shifts in depth with the pointer; from 1 to 24 December one more window is lit each day. **Nutcracker Theatre** opens a red curtain once when the page loads onto a stage with two nutcrackers who salute, a Sugar Plum Fairy and a spotlight that follows the pointer. With reduced motion, or with Effects off, it all stands still. The theme studio files them under **Holidays** instead of an archetype, and Gingerbread Village brings a backdrop of its own, a baking tray.
- **The holiday look of December 2026** (**v1.35.1**). From 1 to 31 December 2026 an install that was already in use is put in **Christmas Classic**, once. A card in the bottom left shows the six holiday themes and offers **Show the other holiday themes**, **Keep it**, or **Back to theme …** with the name of the look you had. Picking a theme that is not a holiday theme answers the card too. A new install is not switched.
- **Quick mode** switches between the light and dark half of the family you are on.
- **Follow system dark mode** shows the light half by day and the dark half by night, following the operating system, also in a background tab.
- **Random theme**: **Off**, **On page refresh**, or **On view change** (switching between the dashboard grid, config, the inbox, the Bookmarks view, Containers or pages). Your saved theme stays underneath and comes back when you turn it off. With follow-system on, only halves that match the current mode are picked.
- **Theme editor**: **Open the theme editor…** recolours any theme, or builds one of your own ([§17.5](#175-custom-themes)).
- **`:theme <name>`** and **`:dark`** switch from the command palette.

<p align="center"><img src="screenshots/manual.md/16-holiday-look.jpg" alt="The holiday card over a corner of the dashboard in Christmas Classic: swatches of the holiday themes and the buttons to browse them, keep the theme or go back" width="420"></p>
<p align="center"><sub>The card that comes with the holiday look.</sub></p>

<a id="the-theme-browser"></a>
<a id="the-theme-studio"></a>

#### 🪟 The theme studio

The theme studio lies over the right of the dashboard, so every change shows on the real page while you make it. Nothing is stored until **Apply**; **Cancel**, the **×** at the top right, **Esc** or a click on the dashboard beside the panel puts everything back, in every tab. On a narrow window it becomes a sheet along the bottom.

<p align="center">
  <img src="screenshots/manual.md/16-look-studio.jpg" alt="The theme studio open beside the dashboard, with tabs for Themes, Backdrop, Surface, Headers, Layout and Looks and a grid of themes to pick from" width="860">
</p>
<p align="center"><sub>The theme studio opens beside the dashboard (<kbd>Shift</kbd> + <kbd>A</kbd>), so every change shows on the real page until you press Apply.</sub></p>

**Wider.** Drag the panel's left edge to widen it, or focus the edge and use **`←`** / **`→`** (with **`Shift`** for bigger steps); a double-click gives the default width back. It never goes narrower than the default, where the six tabs fit, and always leaves 240 px of the page beside it. The width is kept per browser.

| Tab | What it changes |
|---|---|
| **Themes** | The theme itself ([above](#171-themes)) |
| **Backdrop** | Which backdrop is drawn and its settings ([§17.4](#174-type-and-background)) |
| **Surface** | Depth, glow, effects and card glass ([§17.3](#173-surfaces)), and the layout preset |
| **Headers** | How category names read above their bookmarks ([§17.6](#176-grid-and-rows)) |
| **Layout** | Type, text contrast and favicon harmonization |
| **Looks** | Ready-made combinations of the tabs above |

- A **dot** on a tab marks what you changed there since opening.
- **Applies to**: *This theme* or *All themes*: whether the backdrop and the surface belong to the theme on screen or hold for every theme (the same switch as **Use these for every theme**).
- **Compare** shows the look from before you opened the browser until you press it again; holding **`\`** does the same for as long as you hold it.
- **Reset tab** undoes the open tab; **🎲** tries something at random in it. **Reset all** puts everything except Layout back to a fresh install's look, for every theme.
- **`←` / `→`** move between tabs, **`⌘/Ctrl + Enter`** applies, and **Enter** on a theme card picks it.
- **✎ Edit** on a card of your own, **✎ Recolour** on a packaged one, or **`e`** on a focused card opens the theme editor ([§17.5](#175-custom-themes)) in place of the grid; **← Themes** goes back. The other tabs have a link **✎ Edit ‹theme›** at the top. Colour changes show on the page and are kept on **Apply** like everything else; **Cancel** and **Compare** include them, and **Reset tab** in the editor puts the colours back.
- **Use this theme's look**, above the grid, appears once a theme of your own carries a look. Off, picking such a theme leaves the look on screen as it is.
- **Save as theme…** turns what is on screen into a new theme of your own: a name (it suggests "‹theme› — mine"), **Bring this look along**, and **Make the light/dark half too** when the theme has two. It is saved at once and opens in the editor; picking it still waits for **Apply**, so **Cancel** keeps the new theme and puts the old one back on screen.

<p align="center"><img src="screenshots/manual.md/16-theme-browser.jpg" alt="The top of the theme studio: its tabs, the search box, filters, the theme in use and the first theme cards" width="490"></p>
<p align="center"><sub>The top of the Themes tab: search, segments, character chips and the first cards.</sub></p>

<a id="looks"></a>

**Looks** set backdrop, surface, headers and type in one go, and leave the theme's colours alone. After using one, every part can still be tuned in its own tab.

| Look | What it draws |
|---|---|
| **Glass** | A photo-like sunset backdrop, glass cards, clean headers |
| **Glass boxed** | Mountains, boxed headers, a little more blur |
| **Frosted** | Bokeh, lots of blur, see-through cards |
| **Aurora** | Northern light behind clear glass |
| **Night sky** | Stars on a darkened page, quiet labels |
| **Soft** | A blurred wash of colour, calm cards |
| **Desert** | Warm dunes tinted by the theme, with counts |
| **Paper** | Contour lines and near-solid cards, accent underline |
| **Blueprint** | A drafting grid, edged cards, boxed headers |
| **Terminal** | Scanlines, solid cards, bare labels |
| **Neon** | Bright prisms, see-through cards, group cards |
| **Plain** | No backdrop, solid cards, label headers |

<p align="center"><img src="screenshots/manual.md/16-looks.jpg" alt="The Looks tab of the theme studio: a short explanation, then the first looks, each with a picture, a line, what it sets and a Use button" width="489"></p>
<p align="center"><sub>The Looks tab; Use shows a look on the page at once.</sub></p>

<a id="themes-that-catch-the-light"></a>

#### ✨ Themes that catch the light

How a theme catches the light is part of its character, not a group of themes of its own. The shine (a lit band across each surface and a brighter top edge) belongs to the **Lacquer** character; **Enamel** is glazed and rounder, and **Neon** lets the accent leave the surface as a halo. The **Lacquer** chip in the theme studio shows every family that shines.

Ten families still carry *Gloss* in their name, from when they were the only ones that shone: **Gloss Obsidian**, **Chrome**, **Candy**, **Amber**, **Sapphire** and **Rose Gold** are Lacquer; **Gloss Emerald** and **Pearl** are Enamel; **Gloss Neon Tide** and **Ultraviolet** are Neon. Searching `gloss` finds them by name.

The shine is drawn with the glow. When you pick a theme that shines while **Glow** is off, nextDash offers once to turn Glow to *Soft*; with Glow off, it looks matte. **Effects** set to *Off* also leaves the shine out ([§17.3](#173-surfaces)).

**Any theme can shine.** The **Gloss** slider in the theme editor sets how much light a raised surface catches, for a theme of your own or a recoloured packaged one ([§17.5](#175-custom-themes)).

<a id="172-character"></a>

### 17.2 Character

Every packaged theme names one of twelve archetypes. The archetype decides what
kind of surface a theme draws, which a palette cannot express.

| Archetype | What it draws |
|---|---|
| **Lacquer** | A band of light across a polished surface |
| **Glass** · **Frost** | You look through it; frost has stopped being clear |
| **Aurora** | About the page behind everything, rather than the surfaces on it |
| **Neon** | The accent leaves the surface as a halo |
| **Velvet** | Deep and unlit; the light goes into the shadow beneath |
| **Enamel** | Round and glazed at once |
| **Brushed** · **Carbon** | A grain, in one direction or woven |
| **Paper** · **Terminal** · **Ink** | Matte, square-ish, and carried by the type |

The eight theme groups of **v1.28.2** ([§17.1](#171-themes)) are not archetypes: a group is an idea about how a page is laid out and drawn, and each of its themes still wears one of the twelve materials. The studio shows the groups as extra chips in the Character row and as a badge on the card.

The chips in the theme studio filter on it, and searching finds an archetype
by name, or by a word from the line each family carries.

<p align="center"><img src="screenshots/manual.md/16-character-chips.jpg" alt="The character chips in the theme studio: All, Lacquer, Glass, Frost, Aurora, Neon, Velvet, Enamel, Brushed, Carbon, Paper, Terminal and Ink" width="481"></p>
<p align="center"><sub>The character chips filter the theme cards.</sub></p>

A theme's character is editable in the theme editor, for packaged themes as
well as your own: the archetype, the grain's angle and strength, the shine, the
roundness, and the surfaces the theme asks to be drawn at.

<a id="173-surfaces"></a>

### 17.3 Surfaces

These change how any theme is drawn. Depth, Glow, Effects, Category surface, Widget background, Widget opacity and Card glass are on
the **Surfaces** tab; Text contrast and animations on **Theme**, favicon
harmonization in the **Favicons** panel on **Rows**. The first four start on **Follow the theme**: each theme states what
it was drawn for, and picking a theme brings its answer with it.

| Setting | Choices |
|---|---|
| **Material style** | **Follow the theme** (default) · Signature · Classic. Signature draws each material with a surface of its own, so glass, frost and aurora stop looking like one pane in three colours; Classic is the flat surface as it was before the new look ([§17A](#17a-the-new-look)). *Follow the theme* takes the install-wide answer, which is Signature unless you changed it; Signature and Classic set the theme you are on. With **Use these for every theme** on, the choice holds for the whole install and *Follow the theme* is not offered. |
| **Accent of the neutrals** | **The theme's own** (default) · Blue · Teal · Green · Amber · Rose · Violet. One colour for the eight neutral themes (Neutral, Stone, Gray, Zinc, Slate, Chalk, Concrete, Black); every colour reads on every base, light and dark. Other themes keep their own accent. |
| **Depth** | **Follow the theme** (default) · Flat · Soft · Rich · Vivid · Glass. The steps add a tint in the greys, raised surfaces and a faint wash of light behind the page; Glass blurs what is behind a surface and sits beside the ladder rather than on it. Menus are never blurred. |
| **Glow** | **Follow the theme** (default) · Off · Soft · Full. How far the theme's colour carries around a surface. Flat has no glow. |
| **Effects** | **Follow the theme** (default) · Off · Held back · Full. How loudly the character is drawn: the shine, the glow, the grain, and how round the corners are. Off leaves the palette and nothing else. |
| **Category surface** | **Follow the theme** (default) · Glass · Card · Open. What a category and a widget sit on: a see-through pane, a solid card, or nothing at all. Flat depth asks for Open. |
| **Widget background** | **Background** (default) · None. Sets what tells a widget from a category: a title strip with a line under it, on every surface, and a card round the widget where nothing else is one (*Open*). None draws a widget like a category. A stored *Automatic* from an earlier version reads as Background. |
| **Widget opacity** | 0–100 % (default 50): how solid the card and its strip are, as a share of the theme's surface colour. At 0 you see through to the page; the strip keeps a faint tint. |
| **Enable animations** | On · Off. Off stills the motion across the app |
| **Animations in views and modals** | On (default) · Off. The Bookmarks, Inbox, Containers and tag views, and the modals, rise in as they open. **Enable animations** off still wins. |
| **Animation speed** | Slow · **Normal** (default) · Fast. How quickly those views and modals come in. |
| **Card glass** | **Follow the theme** (default) · Own. At depth Glass, how solid the panes are (**Opacity**) and how far the page blurs behind them (**Blur**), with **A thin edge round the panes** if you like. **Text on a pane** shows the contrast that is left, and warns when it gets low. With a layout that draws no cards (Default, Compact, Masonry, List), *Own* gives every category a pane of its own; the **Layout preset** is repeated here for that reason. When the theme on screen is not at depth Glass, a button offers to switch to it. |
| **Use these for every theme** | Off (default), depth, glow, effects, the backdrop and the card glass belong to the theme you are on and each theme keeps its own; on, they hold across the whole install and a theme brings nothing of its own. |
| **This theme** | **Back to the theme's own** puts them back to what the theme asks for. |
| **Text contrast** | Soft · Normal · High · Maximum. How far the fainter text sits from its surface |
| **Favicon harmonization** | Off · On, with **Muted**, **Tinted** or **Overlay** and an intensity. Stored per theme, so the light and dark halves are set separately. |

<p align="center"><img src="screenshots/manual.md/16-surfaces.jpg" alt="Appearance, Surfaces: Depth, Category surface, Widget background, Widget opacity, Glow and Effects, each in one column with its ℹ" width="720"></p>
<p align="center"><sub>Appearance → Surfaces: every row ends on the same edge; Widget background and Widget opacity sit between Category surface and Glow.</sub></p>

<p align="center"><img src="screenshots/manual.md/17-animation-speed.jpg" alt="Appearance, Text and motion: Enable animations, Animations in views and modals and the Animation speed choice set to Normal" width="560"></p>
<p align="center"><sub>Appearance → Text and motion: the two switches and the speed.</sub></p>

While Depth, Glow, Effects and Category surface say *Follow the theme*, changing one belongs to
the theme on screen: switch away and back and it is still there, and every
other theme keeps its own. The backdrop and the card glass work the same way.

<p align="center"><img src="screenshots/manual.md/16-look-layers.svg" alt="A look is five layers from the top down: the theme, the material, the surface, the effects and the backdrop. A note beside them says that material, depth, glow, effects, the category surface and the backdrop start on Follow the theme, that a change belongs to the theme you are on, and that Use these for every theme holds one answer for the whole install. The layers slide in one by one" width="720"></p>
<p align="center"><sub>The five layers of a look, and who answers for them.</sub></p>

`:depth`, `:surface`, `:effects`, `:widgetbg`, `:widgetopacity`, `:glow`, `:contrast`, `:backdrop`, `:pattern` and `:harmonize` change these from the command palette.

<a id="174-type-and-background"></a>

### 17.4 Type and background

- **Typeface**: Source Code Pro, JetBrains Mono, IBM Plex Mono, Inter, IBM Plex Sans, DM Sans or System UI, or **upload a font file**. The typeface you pick sets the dashboard: the header bar, the bookmark grid and the search panel. A fresh install reads in Source Code Pro there, and Inter stays one pick away. Config, the Inbox, Tags, Containers, the modals and the other views read in Inter, whatever you pick. The size is medium (**M**) on a fresh install. An install that has a size keeps it; one still on the old default moves up once. Code, addresses and key chips are set in Source Code Pro, or in the monospaced typeface you pick; a proportional one leaves them on Source Code Pro.
- **Weight**: Normal, Semi-bold or Bold. **Size**: seven steps from XS to XL, **M** by default; pointing at a size previews it.

Type is in the **Type** panel on the **Theme** tab; everything behind the bookmarks is on the **Background** tab, drawn in three layers from the bottom up: the theme's backdrop, a pattern over it, and a background of your own on top.

- **Source**: **Auto** (follows the theme), **None**, **Gradient** or **Image**. **Opacity** (65–100%) fades it so the bookmarks stay readable. A background of your own is drawn over the theme backdrop.
- **Theme backdrop**: **Follow the theme** (default), **Choose one** or **Off**. Every theme draws a backdrop of its own, in its own colours: each theme pair, each Look and Ocean has a recipe drawn for it, and a terminal theme gets scanlines or a drafting grid, a paper theme contour lines or linen, Concrete its bricks. Each light and dark half share one. *Follow the theme* names the one it draws (*This theme draws …*), and *Choose one* opens the picker:
  - **A short view first.** The theme's own backdrop (*This theme*), a few of the same group (*Like it*) and the ones you used lately (*Used lately*, kept in this browser only).
  - **All backdrops (285)** opens the whole library. Chips narrow it by group, a search box looks through names and groups, and a line counts what is shown (*n of 285*). Hide it again with **Hide all backdrops**.
  - **Thumbnails** are drawn in the colours of your theme, and only when they scroll into view, so a long list stays light on a slow machine.

  The colour-burst backdrops are loud, so each is drawn over a floor of theme tint. **Theme tint** can raise it but never go below it.

  Like depth and glow, the choice belongs to the theme you are on unless **Use these for every theme** is on ([§17.3](#173-surfaces)). `:backdrop` turns it on or off from the command palette.
- **Backdrop settings**: below the backdrops in the theme studio. **Intensity**, **Scale** and **Variant** (with **🎲** for a new one) change the theme's backdrop; **Blur**, **Brightness**, **Saturation** and **Theme tint** soften it and your own background image alike. **Quiet centre** fades the backdrop toward the page colour behind your bookmarks, so a pattern or a scene stays at the edges of the window and out of the way of the text; at 0 the backdrop is drawn edge to edge, and the value is kept per theme, with the install-wide number as the fallback. Only the backdrop blurs, never the bookmarks. **Back to the defaults** resets all eight.
- **Pattern over it**: **Follow the theme**, **Dots**, **Grid**, **Lines**, **Hatch** or **None**. The pattern is a texture drawn over the backdrop. Left to the theme, there is none while a backdrop is shown; with the backdrop off, most themes ask for dots.

<p align="center"><img src="screenshots/manual.md/16-backdrops.jpg" alt="The Backdrop tab of the theme studio: Theme backdrop on Follow the theme, which draws scanlines, and the backdrop settings intensity, scale, variant and blur" width="489"></p>
<p align="center"><sub>The Backdrop tab: the backdrop the theme draws, and its settings.</sub></p>

<a id="175-custom-themes"></a>

### 17.5 Custom themes

**Open the theme editor…** on the Theme tab opens the editor as a page of its own; the back link above it returns to Theme. A link to `/#config/appearance/custom-themes` opens it directly.

- **Your themes**: **Add custom theme**, edit, reorder (↑ ↓), delete, **⤓** export to a JSON file, and **Import theme…**. A theme you make appears in the theme list beside the packaged ones.
- A custom theme can set everything a packaged theme can: its colours, and under **Shape & character** its character, corner roundness, surface opacity, blur, glow, the **Gloss** slider (how much light a surface catches), the grain's direction and strength, the category titles, the backdrop (**Automatic** or any of the 285 backdrops, shown as tiles in the theme's own colours), and the depth and effects it asks to be drawn at. It has a light and a dark half, like the built-in themes.
- **This theme's look** (in the theme studio's editor): a theme of your own can bring a look along: backdrop and its sliders, card glass, depth, headers, type and spacing. **Take the look on screen** stores what you see, **Clear** removes it, and both halves of a pair share it. Picking the theme (a card, the Theme picker or `:theme`) applies the look; switching halves with Quick mode or the system's dark mode does not, and neither does Random theme. A theme file carries its look.
- In the **Theme** picker your themes come first, in a group of their own, and the closed picker says **· yours**; a recoloured packaged theme says **· recoloured**.
- A contrast check warns when text is too faint against its background.
- **Packaged themes**: recolour any theme that ships, or the base light and dark palettes. **Reset defaults** puts a theme back.
- Changes preview live on the dashboard behind config; leaving the tab drops an unsaved preview. On a phone the editor is read-only.

<details>
<summary>📷 Screenshot: the theme editor</summary>

<p align="center"><img src="screenshots/manual.md/16-theme-editor.jpg" alt="The theme editor in Config, Appearance: the colours of a theme in text, surface and accent groups, with Use this theme, Duplicate, Export theme and Import theme buttons" width="860"></p>

</details>

<a id="176-grid-and-rows"></a>

### 17.6 Layout and rows

**Layout** tab: panels **Bookmarks layout** and **Categories across columns**.

| Setting | What it does |
|---|---|
| **Columns per row** | A dropdown, 1–8: the most the grid uses. A narrower window takes as many as fit, and one only when two no longer fit; a phone held upright always shows one. The page grows with the setting, so five and six columns work on a window wide enough for them (**v1.28.2**) |
| **Layout preset** | Default, Compact, Cards, Terminal-ish, Masonry (default on a fresh install), List, Widgets and Launcher (large icon tiles) |
| **Density** | Comfortable, Compact, Dense or Auto (default on a fresh install). One setting for the dashboard, the inbox and the Containers view; the Bookmarks view has its own row height ([§18.4](#184-config--bookmarks)) |
| **Space between categories** | Follow the theme (default; balanced, and Airy on Confetti) · Snug · Balanced · Airy. The gap down the page, between rows of categories |
| **Space between columns** | Follow the theme (default; balanced, and Airy on Confetti) · Snug (12 px) · Balanced (24 px) · Airy (40 px). The gap across the page, between one column and the next. `:columngap` sets it from the palette, and the theme studio has it on its Layout tab |
| **Page margins** | Full width · Tight · Snug · **Balanced** (default, in the middle) · Roomy · Airy · Spacious. The empty band left and right, in the theme studio's Layout tab too. Three steps are narrower than Balanced and three are wider. The narrow ones let the columns grow wider into the room they give back; **Full width** leaves almost no edge and takes the ceiling off the page, so on a big monitor the columns use the whole window (**v1.28.2**). The wide ones pull the columns together, Spacious the most. `:margins` sets it from the palette |
| **Pack columns tightly** | Categories fill the columns without waiting for a full row |
| **Hide empty categories** | |
| **Launcher icon size** | Small, Normal or Large, for the Launcher preset |
| **Start with categories collapsed** | Every category starts folded |
| **Items per category** | 10–50 or Unlimited: how many bookmarks show before *+ N more*. Unlimited is not available while a category spreads |
| **New categories spread across columns** | On by default. Only for categories made from now on ([§9.5](#95-spreading-a-category-across-columns)) |
| **Turning spreading off covers** | The current page or every page: what **Turn off** acts on; it puts every category back to one column |

Small drawings beside the shape settings show what a value looks like.

<p align="center"><img src="screenshots/manual.md/16-layout-spacing.jpg" alt="Appearance, Layout: the Bookmarks layout panel with Columns per row, Category spacing, Space between columns and Page margins as dropdowns, each with a small drawing of the choice in force" width="520"></p>
<p align="center"><sub>Appearance → Layout: the room down the page, the room across it and the band at the edges are three settings. *Follow the theme* is the first choice of the first two.</sub></p>

**Rows** tab: panels **Favicons**, **Category header** and **Bookmark display**. The first two lines are the Favicons panel; **Favicon harmonization** (Muted, Tinted or Overlay, with an intensity, stored per theme) is in it too.

| Setting | What it does |
|---|---|
| **Show favicons** | Bookmark icons on or off. With icons on, a video's **▶** sits on the corner of its icon; with them off, beside the name |
| **Change bookmark color when offline** | A broken row takes the status colour |
| **Shortcut letters on rows** | **Always** (default; a column down the right of each category) · **Only on the row you are on** · **Never**. The shortcuts keep working in every mode |
| **How a row lights up** | **Subtle** (default) or **Strong**: how far the accent carries across the row you are on |
| **Row status** | Chips for the online/offline status colours, **a loading state while checking** and **ping times**. A new install starts with **Online/offline** on and the other two off; an install that already has these settings keeps them |
| **Show tags on bookmark rows** | And **Tags shown before "+N"** |
| **Category header** | How a category's name reads above its bookmarks. **Style**: Follow the theme (default), Clean, Underlined (optionally in the accent colour), Boxed, Label or Group card, which wraps the category and its bookmarks in one pane. **Size**: Small (default), Medium or Large; an install that was still on Medium moves to Small once. **Shown in the header**: chips for the category icon (chosen per category, from its menu), the count of bookmarks on the right, and the underline |

**Previews** tab: one panel, **Link preview cards**: Off · On hover (default) · Keyboard only, a hover delay (Fast, Balanced, Calm, Unhurried) and **What the card shows**, as chips: image, site, author & date, video player, description, your note, tags, status & uptime, opens, shortcut & location ([§4](#4-the-dashboard)).

<p align="center"><img src="screenshots/manual.md/16-appearance-rows.jpg" alt="Config, Appearance on its Rows tab: the open Favicons panel, the open Category header panel with its Style and Size choices and the Icon, Count and Underline chips, and the folded Bookmark display panel with a line of its values" width="860"></p>
<p align="center"><sub>The Rows tab: two panels open, the third folded to its values; the header extras are chips.</sub></p>

<details>
<summary>📷 Screenshot: the Compact layout preset at Dense density, full page</summary>

<p align="center"><img src="screenshots/manual.md/04-density.jpg" alt="The Home page with the Compact layout preset and Dense density: lower rows and less space between the categories, in three columns" width="860"></p>

</details>

<a id="177-header-and-action-buttons"></a>

### 17.7 Header and action buttons

See [§4](#4-the-dashboard) for what each part does. The settings:

- **Header** tab, panels **Header** and **Browser tab & branding**: button style (plain or boxed), page tabs on/off, page names in tabs, page switcher style, page tabs before *+N*, the dashboard title, and chips for the dashboard, inbox, config and Bookmarks-view buttons. The browser tab sits in the second panel: the page name in the browser title, a custom title and the favicon upload, also used when nextDash is installed as an app. Where the clock and weather stand is set on Date & weather ([§17.8](#178-date-and-weather)).

The **Header** tab also has a **Quick launch** panel ([§6](#quick-launch)): show the corner button, open the panel by drawing circles with the mouse, how many circles it takes (1 to 3 in halves), how many bookmarks it holds at most (2, 4, 6, 8, 9 or 12; 8 unless you change it), what fills the panel beyond the bookmarks you added (pinned, then most opened; pinned only; most opened only) and when it closes on its own (never, 3, 5 or 10 seconds).
- **Action bar** tab: **Show the action buttons** leads, since it decides whether the rest matters; then where the fixed buttons stand (a column on the right by default), **Button size** (extra small to extra large; medium by default, one step up from the 28 px squares the bar had, which are now *small*), action buttons before *+N*, show the key on each button (off for new installs), slide a docked bar away after loading (2 seconds by default), how the buttons come into view each time the bar appears (off by default; a dropdown, where picking a style plays it on the real bar at once), and one chip per button. See [§4](#4-the-dashboard) for what sliding away looks like and how the bar comes back.

Each chip group has **Show all / Hide all**.

<p align="center"><img src="screenshots/manual.md/16-appearance-action-bar.jpg" alt="Config, Appearance on its Action bar tab: Show the action buttons, where the bar stands, Button size set to Medium, the key switch, the animation dropdown and the nine button chips" width="860"></p>
<p align="center"><sub>The Action bar tab: size and animation are dropdowns, the eleven buttons are chips.</sub></p>

<a id="178-date-and-weather"></a>

### 17.8 Date and weather

- **Clock & weather** leads the tab: where they stand (beside the view name, in a column of their own, or on their own line).
- **Date & time**: show date, show time (chips), date format, 12- or 24-hour clock. **Greeting style** (**v1.36.0**): **Lively** (the default) or **Classic**, with **Your birthday** (month-day) for the lively one ([§4](#the-header)).
- **Weather**: on or off, **Location source** (a city you type in **Weather location**, or *Automatic (by IP)*), Celsius or Fahrenheit, refresh interval. The Weather widget reads the same settings, and with Fahrenheit the Glances page writes its temperatures in °F too. In its own panel, **Weather widget**, **More places for the weather widget** takes up to two more cities, separated by a semicolon (`Amsterdam; Berlin`): the widget then gets a button per place to switch between them, and remembers the one you picked in this browser. The header keeps showing the first place. Left empty, the widget is as before.
- **Calendar**: **Calendar URL** (the link in the date popover) and **Calendar feed URL (.ics)** (what the Calendar widget reads).

**The rest screen.** For a tablet on the wall or a second screen: after five minutes without mouse, key or touch the dashboard dims until it only shines through, with a large clock, the date, the weather and one line about your services over it. **Config → Behavior → General → Rest screen** switches it off or on and sets the time, from 1 to 60 minutes. It is on by default; if you already had a dashboard, a row in the notifications bell asks once whether you want to turn it off. A phone never gets it. The line says that everything is up, or names what is down among your monitors and network checks; with nothing being watched there is no line, and when nextDash itself does not answer it says so. The weather shows when *Show weather next to the date* is on. Any movement, key or touch brings the dashboard back as it was, and that first click or key does nothing else. It stays dark with a light theme too, and it waits while a video plays, a window is open or something is full screen. To have it on one tablet only, switch on **Keep settings on this device only** there first.

<details>
<summary>📷 Screenshot: the rest screen</summary>

<p align="center"><img src="screenshots/manual.md/04-rest-screen.jpg" alt="The rest screen: the dimmed dashboard behind a large clock, with the temperature, the weather and the date at the right, and a green dot with Everything is up"></p>

</details>

<a id="179-finding-and-resetting"></a>

### 17.9 Finding and resetting

Each tab has a filter beside **Only changed**. When the filter (or **Only changed**) finds something on another tab too, the line under the list names that tab with a count (*Also found on: Header 2*); a click opens it and keeps the filter. A match inside a folded panel (or on one chip) opens that panel. **↺** resets one setting, **Reset panel** a whole group. `Ctrl/Cmd + Shift + K` finds any setting ([§18](#18-config)).

<sub>[↑ Contents](#table-of-contents)</sub>

---

<a id="17a-the-new-look"></a>

## 17A. 🪞 The new look

> [!NOTE]
> **In short:** every material now has a surface of its own, and cards, headers, menus, dialogs and the side panel are drawn as one design. Every install that ran an earlier release moved onto **Aurora Glass** once; a fresh install now starts on Aurora Glass. Your bookmarks, settings and own themes stayed exactly as they were, and the old look is one choice away.

<sub>[↑ Contents](#table-of-contents)</sub>

<a id="17a1-what-changed"></a>

### 17A.1 What changed

Before, a theme was mostly a palette on one surface. Its *character* (glass, frost, aurora, lacquer and so on) scaled a few numbers, which is why glass, frost and aurora read as the same pane in three colours. Menus, dialogs and the views each took the look from a different place.

Now the material decides how everything is built:

| Material | What it draws |
|---|---|
| **Lacquer** | A band of light across a polished surface |
| **Glass** · **Frost** | A pane you look through, with a shine per column; frost has stopped being clear |
| **Aurora** | The page behind everything, with a pane over it |
| **Neon** | A glowing top edge that fades down, and no outline |
| **Enamel** | A glazed tile, thick only at the bottom |
| **Brushed** | A grain in one direction, with a shine that stays inside its own column |
| **Carbon** | A woven grain |
| **Paper** | An index card: a double rule and a red line under the head |
| **Terminal** · **Ink** | Square, matte and carried by the type; Ink puts a bar on the top edge of a layer |

The same drawing reaches every part of the app, in four levels of elevation:

- **Categories and widgets**: each material draws its own category header and its own widget header, and every category header keeps the `//` that picks it up.
- **Overlays**: menus, dialogs, the quick add bar, the cheat sheet, the preview card and the side panel take the light of their material, and the small layers are closed per material. Reduced transparency closes them; switching effects off flattens them; animations off stay off.
- **Views and Config**: the summary, cards, controls and table heads of the Bookmarks view, Containers and Config lie on the plate of the material.
- **The action bar** is a handle on the screen edge, with the mark of its head and a hairline between its groups.

<p align="center">
  <img src="screenshots/manual.md/16a-classic.jpg" alt="A category, the health tile and the Glances tile drawn in the Classic surface: flat panes with a title strip and a rule under it" width="420">
  <img src="screenshots/manual.md/16a-signature.jpg" alt="The same category and tiles drawn in the Signature surface: rounded panes with a lit edge, a head of their own and a shine" width="420">
</p>
<p align="center"><sub>The same page, drawn in <b>Classic</b> (left) and <b>Signature</b> (right).</sub></p>

A few things came with it:

- **The cheat sheet** (`?`) has a search field, lists its topics in columns, and shows the keys of the row you pick in a dock underneath. Its cards stay whole in Safari.
- **Add and edit bookmark** has two columns and a live preview ([§5](#5-adding-bookmarks)).
- **The popover arrow** points at the control you pressed, follows it when the popover is hidden and shown, and clears when it hides.
- **Bookmark rows** take one inset from one variable, so icons line up with and without a ping.
- **The keys**: `Shift + G` opens Glances from every view, so the last row of a list is `End` and no longer `G` ([§7](#7-keyboard)).

<a id="17a2-why"></a>

### 17A.2 Why

The new look is drawn per material, and the themes were redrawn with it. Keeping the old drawing next to the new one would have meant two of everything: two sets of surfaces, two sets of headers, two sets of menus. With one design that every part shares, the app looks consistent, and a paper theme can look like paper and a terminal theme like a terminal, instead of three colours of the same pane.

<a id="17a3-everyone-gets-aurora-glass-and-the-way-back"></a>

### 17A.3 Everyone gets Aurora Glass, and the way back

**Aurora Glass** (northern light behind a pane you can see through) was the default theme of version 1.22.0, and that release moved every existing install onto it.

- **A fresh install** now starts on Tarnished Brass (it started on Aurora Glass in v1.22.0 and later) and sees nothing of what follows: no dialog.
- **An existing install** moved onto it **once**, when it first ran this release. It stays on the half it was on: a dark theme became Aurora Glass dark, a light one Aurora Glass light. An install that was already on Aurora Glass moved nowhere and sees no dialog.
- **What stays.** Your bookmarks, categories, pages, settings and your own themes are exactly as you left them. Only the theme changed, and the theme you had is remembered.
- **A dialog says so, once.** It names the theme you had and the theme you have now, tells you what changed, and ends with *This message appears once.* It comes before anything in the bell or the corner. The cards that invited you to a theme browser, to the clock and weather and to Berry are gone; Berry is no longer the default, so there is nobody to invite.

<p align="center"><img src="screenshots/manual.md/16a-migration-dialog.jpg" alt="The dialog that explains the move to Aurora Glass: the theme you had and the theme you have now, a line that your bookmarks, categories, settings and own themes are as you left them, and the buttons Go back, Open the Theme Studio and Got it" width="560"></p>
<p align="center"><sub>The dialog an existing install sees once.</sub></p>

**Getting your old look back**. There are three ways, from the biggest to the smallest:

1. **Go back to your old theme.** The dialog's **Go back to ‹theme›** puts the theme you had back on the page, on the half it had. Closed the dialog already? Open the theme studio (`Shift + A`, or Config → Appearance → Theme → **Open theme studio**), find your old theme under **Themes** (every theme is still there, 223 families) and press **Apply**. `:theme <name>` does the same from the command palette.
2. **Keep the theme, flatten the surface.** Config → Appearance → **Surfaces** → **Material style** → **Classic** draws the theme on the flat surface it had before. It sets the theme you are on, so each theme keeps its own answer; with **Use these for every theme** on, it holds for the whole install.
3. **Both.** Pick your old theme and set its Material style to Classic, and the dashboard looks as it did before.

<p align="center"><img src="screenshots/manual.md/16a-material-style.jpg" alt="Appearance, Surfaces: the Material style choice set to Follow the theme, with the line that explains it, above the Accent of the neutrals" width="720"></p>
<p align="center"><sub>Appearance → Surfaces → Material style.</sub></p>

The themes of version 1.0.0 are there too: **ThinkDashboard Classic** brings back the colours and the grid of dots of that release, and the current one is now **ThinkDashboard Modern**.

<a id="17a4-backdrops"></a>

### 17A.4 New and changed backdrops

A theme's backdrop is the picture behind your bookmarks. There are now **285** (there were 29 before the new look and 75 in v1.22). The first 75 are shared: **every material has a pool of its own**, from seven to seventeen recipes, and a theme's choice comes from the pool of its material. The rest are drawn for a single theme pair, a Look or Ocean each, in that theme's colours, and belong to no pool. Two paper themes can have different backdrops, and both are paper backdrops. A terminal theme gets scanlines or a drafting grid, not a soft curtain.

- **New**: haze, veil, spotlight, silk, caustics, dawn, linen, dotgrid, ruled and grain (calm, for reading); flare, spectrum, inkdrop, sunburst, tide, confetti and ember; and a family of patterns: scales, seigaiha, diamonds, bricks, checker, zigzag, isocube, tartan, rays, stitch, moire, deco, terrazzo, bauhaus, circuit, triangles, herring, windows, bubbles, petals and bamboo. Patterns now replace the colour washes that some themes drew before.
- **For one theme**: Ocean draws its blue sea (`oceanblue`) and Concrete its bricks. The four Unraid themes get a rack and terminal backdrops (`rack`, `crt`, `bootlog`, `digirain`, `cellgrid`), card panels and the colours of a server.
- **For one family** (**v1.28.2**): eighteen backdrops, drawn for one theme group family each, which brings the library to 285: `gallerywall`, `typesheet` and `zenwash` (Stationery: a gallery with arched doorways, a Swiss modular grid, a raked gravel garden), `sundial` and `cloudstrata` (Living), `hudhorizon` and `decocurve` (Instrument: an artificial horizon, a dive profile), `labeltape`, `keycapfield` and `rackcables` (Tactile), `papercuts` and `filmstrip` (Spatial), `metrolines` (Cartographic: a transit network), `stampfield` and `inkspeckle` (Riso) and `softsquares`, `amberhorizon` and `shapetiles` (Legible, quiet enough to keep the contrast). The other seven families keep an existing backdrop.
- **Redrawn**: hexagons, chevron, prism, sunset, dunes, mountains and blueprint are drawn finer, the loud ones are calmed, and bokeh is now a small honeycomb.
- **Colour**: every recipe carries the colour of its theme, a dark page carries more of it, and 65 dark themes moved to colour recipes. Textures that had lost their colour have it back.
- **Quiet centre**: a slider under Appearance → Background → **Fine-tune** that fades the backdrop toward the page colour behind your bookmarks, so the pattern stays at the edges of the window and out of the way of the text. It is kept per theme.

<p align="center"><img src="screenshots/manual.md/16a-backdrops.jpg" alt="The Backdrop tab of the theme studio with the grid of backdrops, each drawn in the colours of the theme" width="489"></p>
<p align="center"><sub>The Backdrop tab: every backdrop, drawn in the colours of your theme.</sub></p>

Choosing one yourself works as before ([§17.4](#174-type-and-background)): **Theme backdrop → Choose one**, or **Follow the theme** to let the theme pick from its pool.

<a id="17a5-neutrals"></a>

### 17A.5 The neutral themes

The eight neutral themes (Neutral, Stone, Gray, Zinc, Slate, Chalk, Concrete and Black) now sit on one lightness ladder, each with a material and a backdrop of its own. **Accent of the neutrals** (Appearance → Surfaces) gives all eight one colour: blue, teal, green, amber, rose or violet. Every colour reads on every base, light and dark. Other themes keep their own accent.

---

<a id="18-config"></a>

## 18. ⚙️ Config

> [!NOTE]
> **In short:** Config is a view inside the dashboard, with a section for each part of nextDash. Open it with `,`, find any setting with `Ctrl/Cmd + Shift + K`, and most Config changes save the moment you make them.

Config is a **view inside the dashboard**: same tab, no page load.

<p align="center">
  <img src="screenshots/manual.md/17-config.jpg" alt="Config on its Overview: the list of sections on the left, what needs you at the top, and cards for bookmarks, inbox, containers and health" width="860">
</p>
<p align="center"><sub>Config opens on its Overview, with the sections down the left.</sub></p>

| To open | To leave |
|---------|----------|
| **`,`**, **`<`**, the gear, or `/#config` | **`Escape`** (when nothing is open on top and you are not typing), `0`–`9` (`0` is the tenth page), or the browser's Back button |

Config reopens on the section and tab you left, for five minutes after you leave. Each section keeps its tab the same way: back within five minutes, it shows the tab you had open there; later, it opens on its first tab. A link like `/#config/appearance/layout` opens a section and tab directly and wins over the remembered place; `/#config/bookmarks/<pageId>` opens Bookmarks for one page. Moving between sections is not a browser history step.

<a id="181-the-sections"></a>

### 18.1 The sections

| Section | What lives there |
|---------|------------------|
| **Overview** | One line of what needs you, then **Your install** (panels for bookmarks, the inbox, containers, health and statistics) beside **From nextDash**: the newest posts, the version you run, the newest features and a tip of the day ([§18.8](#188-overview-help-and-about)). |
| **Appearance** | Look: Theme · Background · Surfaces; Bookmarks: Layout · Rows · Previews; Header & bars: Header · Action bar · Date & weather ([§17](#17-appearance)) |
| **Bookmarks** | View · Tags · Tag suggestions · Your rules · Settings · Local copies ([§18.4](#184-config-bookmarks)) |
| **Watch feeds** | Feeds · Settings: every watched feed with its newest item, and how the news is kept and shown ([§14](#14-watch-feeds)) |
| **Structure** | Categories · Pages · Collections ([§9](#9-pages-categories-and-collections)) |
| **Behavior** | General · Keyboard & search · Notifications & tips · Privacy & sync ([§18.5](#185-behavior)) |
| **Finders** | Your search shortcuts: name, shortcut and URL ([§8.6](#86-finders)) |
| **Monitoring** | Checks · Notifications · Schedules ([§18.5](#monitoring)) |
| **Inbox** | Collecting · List · Panel & clicks · Header icon ([§18.6](#186-config-inbox)) |
| **Data & backups** | Backups & data · Sources · Webhooks · Icons & previews · Trash · Reset ([§20](#20-data-backups-and-import)) |
| **Widgets** | Your widgets, with **Add widget** ([§16.2](#162-adding-and-arranging)) |
| **Containers** | Connection · View · Updates · Alerts ([§18.7](#187-config-containers)) |
| **Unraid** | Connection · How it works: the one Unraid server the Unraid widgets read ([§16.6](#166-unraid-widgets)) |
| **Glances** | Connection · Page · Recording · Notices · Advanced, for up to five hosts (the Glances page and the Glances widget) ([§16A.10](#16a10-config-glances)) |
| **Timeline** | What happened to your services in one stream, with the likely cause of each outage ([§12.8](#128-the-timeline)) |
| **Status page** | The read-only page for the people who use your services: its link, its top, groups and services, and linked maintenance ([§12.7](#127-the-status-page)) |
| **AI Assistant** | One tab, Settings: the switch, the provider, the key, the model and the conversations it keeps ([§24.11](#2411-the-assistant)) |
| **Statistics** | Summary · Usage · Collection · Inbox · Health · Server ([§19](#19-statistics)) |
| **Help** | The in-app guide |
| **Logs** | Server logs · Activity trail ([§21](#21-logs)) |
| **About** | Project · Install · News & features ([§18.8](#188-overview-help-and-about)) |

In the rail the Containers row opens a group labelled **Services** (Containers, Unraid, Glances, Monitoring, Status page, Assistant) and Statistics one labelled **Info** (Statistics, Help, Logs, About); the labels are headings for the eye, not tabs.

Old addresses still land in the right place: for example `/#config/pages-tags` opens Structure, `/#config/data-backups/logs` opens Logs, `/#config/behavior/fresh` opens Bookmarks → Watch feeds, and `/#config/behavior/status` (Status & alerts, before it became a section of its own) opens Monitoring → Checks. The tab ids in addresses did not always change when tabs were renamed: Look is `general`, Grid `layout`, Rows `display`, Action bar `buttonbar`.

<details>
<summary>📷 Screenshot: Config → Appearance, full page</summary>

<p align="center"><img src="screenshots/manual.md/17-appearance.jpg" alt="Config, Appearance on its Theme tab: the tabs in three groups (Look, Bookmarks, Header & bars), the open Theme panel with Browse, Quick mode, Follow system dark mode, Random theme and the theme editor, the folded Text and motion panel below it and a small preview on the right" width="860"></p>
<p align="center"><sub>Appearance: three groups of tabs, the first panel open and the rest folded to one line of values.</sub></p>

</details>

<a id="182-tabs-and-saving"></a>

### 18.2 Tabs and saving

Config is one pane (round its header, its list of sections and its content) on the same surface as the dashboard: glass, card or open, following **Category surface** ([§17.3](#173-surfaces)), like the Bookmarks, Inbox, Containers and tag views. Inside it a panel, an overview card or a table keeps a faint tint and a hairline instead of a pane of its own, so a long settings page still shows where a block starts and ends.

**Appearance**, **Behavior** and **Monitoring** open straight on their settings, in tabs, on the tab you had open in the last five minutes, or on the first one. Appearance's tabs stand in three labelled groups, on one line from about 1440 px wide and wrapping by whole groups below that; Behavior's and Monitoring's stay on one line and scroll sideways on a narrow screen. Every setting of a tab is on it, the ones that change most first, with a short line under each saying what it does. Appearance keeps a live preview of the dashboard beside its tabs ([§17](#17-appearance)).

Bookmarks and Inbox each have a view of their own, and the way to it is the same in both: **Open the Bookmarks view ↗** or **Open the Inbox ↗** at the right edge of the section's header.

**Every change saves the moment you make it**, confirmed by a short message. The exceptions are forms with their own **Save** button: the bookmark form and a widget's settings. Config only writes what changed.

- A short line under a setting says what it does. **ℹ** beside it opens the longer explanation where there is more to say, and is left out where it would only repeat that line.
- **↺** puts one setting back to its default; **Reset panel** puts a whole group back (it asks first).
- **Only changed** hides settings that are still on their default; the **Filter this tab** field beside it narrows the tab by label, hint or option. Both name the other tabs of the section where they find something, and a click goes there. The filter and the count of what is shown stand in the same place on every tab, so moving between tabs does not move them.

<p align="center"><img src="screenshots/manual.md/17-only-changed.jpg" alt="The head of a config section: its name and line, Only changed, a note that everything on the tab is at its default, and the Filter this tab field" width="860"></p>
<p align="center"><sub>Only changed and the filter, at the head of the section.</sub></p>

<a id="183-finding-a-setting"></a>

### 18.3 Finding a setting

**`Ctrl/Cmd + Shift + K`** (or **Find settings** below the section rail) searches every section, tab, setting and help topic. It also finds settings by related words (*uptime*, *wallpaper*, *hotkey*) and by their current value (*8099*, *Monitor*), and shows that value beside the result.

Before you type, the list starts with **Recent**: the last eight settings you opened from here or changed on their tab, newest first, above **All settings**. They are kept in this browser only. Typing leaves the heading out.

<p align="center"><img src="screenshots/manual.md/17-find-settings-recent.jpg" alt="Find settings opened without typing: the Recent heading with Open links in a new tab and Hold notices during quiet hours, and All settings below it" width="760"></p>

<p align="center"><img src="screenshots/manual.md/17-find-settings.jpg" alt="Find settings with quiet typed: one result, Hold notices during quiet hours, under Monitoring › Schedules, with its value Off" width="840"></p>
<p align="center"><sub>Find settings shows where a setting lives and what it is set to.</sub></p>

**Actions.** Besides settings, the list holds a few things to do, marked *Action*. Choosing one goes to where it lives and never changes anything by itself:

| Action | Where it goes |
|---|---|
| **Add a widget** | Config → Widgets, with the Add widget picker open |
| **Open the theme studio** | The theme studio |
| **Show what's new** | The release notes |
| **Check for an update** | The Overview, running the update check |
| **Make or restore a backup** | Data & backups → Backups & data |
| **Import bookmarks** | Data & backups → Backups & data, where the import cards stand |
| **Restore an earlier state of this page** | The history of the page in view |
| **Show what I changed from the defaults** | The list of changed settings |

<a id="what-you-changed"></a>

**What you changed.** **Show what I changed from the defaults** (or **What changed** on the Overview's Settings panel) opens a list titled *What you changed*, with a count. Each row is a setting that differs from the default, with its section and *now … , default …*. Clicking a row goes to the setting. **Copy as text** puts the list on the clipboard, for a bug report or to compare two installs. The list is read-only.

<p align="center"><img src="screenshots/manual.md/18-what-you-changed.jpg" alt="The list titled What you changed, with a count: each row a setting that differs from the default, with its section, now and default values" width="560"></p>
<p align="center"><sub>The What you changed list.</sub></p>

<a id="layout-history"></a>

<a id="page-history"></a>

**Page history.** nextDash keeps earlier states of each page, in one list titled *History of “…”*, newest first. Each row has a tag:

- **Links**: the page's bookmarks and categories, kept together as one state. A state is kept when a save changes them: an edit, an add from the extension or a phone, a move, a delete. Edits made within a minute of each other are one step. Taking a bookmark or a category away is always kept, even inside that minute. Opening a bookmark, a health check or a fetched preview keeps nothing.
- **Layout**: its widgets, their settings and the order of its blocks, kept when widgets are added, moved, closed or changed.

Three ways open it: **Restore an earlier state of this page** in Find settings, **History…** in the page switcher's menu, and **Show history** on the message *This page was changed somewhere else*. Each row says what restoring it would change against the page as it is now: *brings back …*, *takes away …* (the first five names, then *+N more*), *names … as before*, *undoes N edits*, *puts the bookmarks (or the blocks) in another order*. A row that would change nothing is left out.

**Restore** puts that state back. When it only brings things back, it happens at once and a message says so. When it would take something away, a dialog first lists what comes back and what goes. A bookmark that was moved to another page has a row on both pages; its dialog has **Also restore “…”**, on by default, so the bookmark leaves the other page again instead of standing on two. The state a restore replaces is kept as the newest row, so a restore can be undone the same way. Opens, check results and previews are not part of a state: a restore keeps the ones the bookmarks have now. A bookmark that comes back from the history also leaves the trash, and a login it used is dropped when that login was deleted since. Other open tabs of the page are asked to load it again before they save.

Each page keeps up to 20 link states for 30 days, and about 5 MB; the oldest go first. The Unsorted page has no history. Deleting a page, **Delete all bookmarks** and a reset take its history with them. The history is not in a backup, and restoring a backup removes it, because it describes the data the backup replaces.

<p align="center"><img src="screenshots/manual.md/18-layout-history.jpg" alt="The history dialog of a page: earlier states newest first, each tagged Links or Layout, with a line saying what restoring it would change and a Restore button" width="560"></p>
<p align="center"><sub>The history of a page.</sub></p>

**Settings per device.** Settings live on the server, so every browser shows the same dashboard. **Keep settings on this device only** (Behavior → Privacy & sync) keeps appearance and layout in this browser instead. The few settings that stay shared (such as the custom favicon and font, collections, the action bar position, web search and container icons) carry an **all devices** mark.

<a id="184-config-bookmarks"></a>

### 18.4 Config → Bookmarks

**View** is the Bookmarks view's own settings, with a live preview (a fixed GitHub example):

| Group | Settings |
|---|---|
| **The list** | Group by (as last chosen, or fixed), open sorted by, rows per load, address in the row (full, domain, hidden), row height (**Compact**, as tall as a row in Containers and Inbox, or **Comfortable**), colour rows by health |
| **Columns** | Which columns show (tags, shortcut, pinned, opens, last opened, added, usage, score, the plant beside the name) and how many days *usage* covers |
| **Rail** | Open or folded to start; which blocks show: Views, Health, Pages, Tags |
| **Side panel** | Opens on the last tab, Details, Health or Usage; close on a click beside it; width (normal or wide) |
| **Clicking** | A click opens the panel or only selects; a double click opens the bookmark or edits it |
| **Health** | Health in large opens on today, 7, 14, 30 or 90 days; a count on the Bookmarks icon, and whether it shows the most urgent kind or every problem added up |
| **Keys** | The key legend below the list, above it, or hidden |

Row height is this view's own setting: the app-wide density ([§17.6](#176-grid-and-rows)) does not size these rows.

The other tabs:

- **Tags**: rename or delete a tag everywhere ([§10.3](#103-managing-tags)).
- **Tag suggestions** and **Your rules**: [§10.4](#104-tag-suggestions).
- **Settings**: what a new bookmark starts with (**Availability**, which is **Periodic** unless you change it; pinned; monitor interval), when bulk actions ask first, the stale threshold, and **Archive service**, the address used for *See an old copy* (`https://web.archive.org/web/*/{url}` by default; `{url}` stands for the bookmark's address, so a self-hosted ArchiveBox or archive.today works too).
- **Local copies**: [§12.6](#126-keeping-a-copy-of-a-page).

<details>
<summary>📷 Screenshot: Config → Bookmarks, full page</summary>

<p align="center"><img src="screenshots/manual.md/17-bookmarks.jpg" alt="Config, Bookmarks on its View tab: a live preview of two rows with the key legend and a side panel, and the list settings below it" width="860"></p>

</details>

<a id="185-behavior"></a>

### 18.5 Behavior and Monitoring

| Tab | Settings |
|---|---|
| **General** | Language; remember where you were on a page; **Lock layout**; open links in a new tab; **Hypr mode**; allow localhost and private-network bookmarks; **On phones and tablets** ([§23](#23-phones-tablets-and-the-installed-app)); **Notes widget → Notes are processed**, *On the server* (the default) or *In the browser*, which needs no requests while you type ([§16](#16-widgets)) |
| **Keyboard & search** | The keys: **Only shortcuts with Ctrl, Alt or Cmd** ([§7](#7-keyboard)), global shortcuts, shortcut hints on header links, the key legend under the grid, the mode strip; then typing a bookmark shortcut, switch search mode, include finders, search unsorted bookmarks, fuzzy suggestions, prefer matches that start with the query, keep search open when empty, the search hint; and **Web search** (engine, SearXNG address, Brave key, Test connection) |
| **Notifications & tips** | **Notifications bell**: the bell's sound and *Show what changed after an update*; **Small celebrations** (**v1.36.0**): *Off*, *Quiet: a short message* (the default) or *Confetti: the message and a burst*, for the moments when the Inbox reaches zero (once a day), everything that was down is back up, or you reach 100, 250, 500 or 1000 bookmarks; confetti stays away when your system asks for reduced motion; **Offers**: the review, re-check, image-update and browser-extension notices; **On phones and tablets**: hide notifications and corner cards ([§23](#23-phones-tablets-and-the-installed-app)); **Tips and tours**: keyboard tips (they wait in the bell, two a day), the dot on tours you have not seen, every tour (replay it with its button), *Show quick start again*, *Bring back dismissed notifications*, and the list of notices, each **Answered** or **Not shown yet**, with **Show again** ([§4](#corner-cards)). Alerts about outages are under Monitoring, containers and feeds under their own sections; the tab links to them |
| **Privacy & sync** | **Count this install** (on by default, [§24.8](#248-analytics)), analytics, **Check GitHub for new releases**, posts from nextdash.cc; **This device**: **Keep settings on this device only** |

Watch feeds has its own section (Feeds · Settings, [§14](#14-watch-feeds)), and so has Finders; neither is a Behavior tab.

Paste-to-quick-add, the inbox and how a kept link is filed moved to **Config → Inbox** ([§18.6](#186-config-inbox)).

<a id="monitoring"></a>

**Monitoring** is everything about watching your bookmarks: how they are checked, how you hear when one goes down, and when to keep quiet. It used to be the Status & alerts tab of Behavior; old links and saved places open the matching Monitoring tab.

| Tab | Settings |
|---|---|
| **Checks** | Checks in this browser, checks on the server, how monitored bookmarks stand out ([§12.1](#121-availability-modes)), and the **Network checks** panel: the switches, ICMP status and the table of every network check ([§11.14](#network-checks-config)) |
| **Notifications** | Downtime alerts, browser notifications, reminders (and whether a bookmark's reminder is pushed, [§6](#bookmark-reminders)), the weekly digest, and browser notifications for Glances incidents (which kinds is chosen per host in Config → Glances → Notices, [§16A.8](#16a8-notices)) ([§12.4](#124-alerts)) |
| **Schedules** | Maintenance windows and quiet hours ([§12.5](#125-maintenance-windows)) |

<a id="186-config-inbox"></a>

### 18.6 Config → Inbox

The inbox is always on; these tabs set how links reach it and how it looks.

| Tab | Settings |
|---|---|
| **Collecting** | Show the inbox in the header, quick-add a pasted URL, keep links without filing them, file a kept link where its neighbours are, paste destination (ask each time, always add bookmark, always save to inbox), remove from the inbox once promoted |
| **List** | Opens on a filter, sorted by, address in the row, mark unread rows, the key legend, with a live preview |
| **Panel & clicks** | The rail open or folded, side panel width, close on a click beside it, a click opens the panel or only selects, a double click opens the link or edits the note, with a live preview |
| **Header icon** | A count on the Inbox icon, and whether it shows what is unread or everything awake |

<details>
<summary>📷 Screenshot: Config → Inbox, full page</summary>

<p align="center"><img src="screenshots/manual.md/17-inbox.jpg" alt="Config, Inbox on its Collecting tab: enable the inbox, show it in the header, quick-add a pasted URL, keep links without filing them, file a kept link where its neighbours are, and the paste destination" width="860"></p>

</details>

<a id="187-config-containers"></a>

### 18.7 Config → Containers

Four tabs, with the same strip, keys and memory as Config → Inbox. A **Tour** button beside the title plays the same walkthrough as in the Containers view ([§15.1](#151-opening-it)). It opens on the one you looked at last, `#config/containers/<tab>` opens a tab by address, and a setting found with search opens the tab it is on.

| Tab | Panels |
|---|---|
| **Connection** | **Connection**: the Docker socket, actions, the write token and whether this is the container nextDash itself runs in, as the environment set them; nothing here is editable. **Other Docker hosts**: up to four more hosts, each with Test, Edit, Remove and its own Allow actions switch ([§15.11](#1511-other-docker-hosts)). **Safety**: also confirm stop and restart (update and remove always ask first) |
| **View** | **View**: show the Containers view, refresh the list every 2, 5, 10 or 30 seconds, log lines to show (100, 200, 500 or 1000), keep the last hour of CPU and memory for the CPU and RAM columns and the charts, close the side panel on a click beside it, and the key legend: above the list, below it, or hidden. **Links**: the Docker host address that port and web UI links point at. **New apps**: suggest new apps, and what happens to a new one: ask first, add straight away or propose in the inbox ([§15.10](#1510-apps-it-finds-on-its-own)). **Ignored apps**: the apps you turned down, each with Remove. **Hidden containers**: kept out of the view, search and the widget count; they keep running |
| **Updates** | **Updates**: check for image updates: off, every 6, 12 or 24 hours; the window automatic updates run in, **from** and **until** a full hour (03:00 to 05:00 at first) ([§15.5](#155-actions-and-updates)). **GitHub**: a token that raises the rate limit for release notes, for images hosted on GHCR and for nextDash's own check for a new release ([§25](#the-update-check-fails)) |
| **Alerts** | **Notifications**: notify about containers (on by default); also when one uses too much CPU or memory, with the CPU line (50–95 %), the memory line (70–95 %) and how long (5–30 minutes) ([§15.9](#159-notices)). **Muted containers**: where notices go, or that nothing receives them yet, and the containers you muted; × lets one back in |

<p align="center"><img src="screenshots/manual.md/14-connection.jpg" alt="The Connection panel under Config, Containers: Docker socket Connected, Actions On, Write token Not set with a warning, and This container nextdash" width="860"></p>
<p align="center"><sub>Config → Containers → Connection: what the environment set, read only.</sub></p>

The Unraid server has a section of its own, **Config → Unraid**: the Containers view does not use it, only the Unraid widgets do ([§16.6](#166-unraid-widgets)). Their *Set up Unraid* row opens it. It has two tabs and opens on **Connection**: the address and key, then **Widgets**, with the seven kinds as chips, each with an **Add** that opens the Add widget picker on that kind. **How it works** draws nextDash and the server as two boxes with data running between them, with three steps (a Viewer key, the address and key tested and saved, a widget on a page) that are ticked off as they are done; it also says what a widget can do: refresh as often as you set, show as many rows as you choose, open that page in Unraid on a click, and show more when it is wide; with alerts switched on under **Connection**, a stopped array, disk or parity errors and Unraid's own notifications reach your alert channels.

<details>
<summary>📷 Screenshot: Config → Containers, full page</summary>

<p align="center"><img src="screenshots/manual.md/17-containers.jpg" alt="Config, Containers on its Connection tab: the Connection panel with the Docker socket, actions, the write token and this container, and the Safety panel" width="860"></p>

</details>

<a id="188-overview-help-and-about"></a>

### 18.8 Overview, Help and About

**Overview** is the page config opens on. A slim banner at the top links to the feature overview on nextdash.cc. At the top right, under its own heading **Support nextDash**, a card with a Ko-fi button asks for a coffee for those who want to. At the top, one line says what needs you (broken links, monitors that are down, unread inbox items, duplicates, shortcut conflicts, links never checked, containers with an update, certificates that run out within two weeks, widgets that could not read what they show (counted on the page in view) and a failed automatic backup) as chips that each go where the problem is fixed; with nothing to do it says so. Below it, two columns:

- **Your install**: a panel per part of the app, each with a way in (**Open →**) and its own warning in the foot. **Bookmarks**: the count, pages, categories, tags, shortcuts, pins and when you last edited one. **Inbox**: unread, the links added per day over two weeks, how many wait and how long the oldest has. **Containers**: running, stopped, unhealthy and updates available, and which ones, shown only when nextDash can see Docker. **Health**: the healthy share as a ring and the four states (healthy, broken, monitor down, wrong content). **Statistics**: opens this week with two weeks of bars, the most-opened link, the busiest page and the **cleanup score** with what lowers it most. **Settings**: how many settings differ from the defaults, with the sections that hold most of them, and **What changed**, which opens the list ([§18.3](#183-finding-a-setting)); with nothing changed it says *Everything is as it came out of the box.* The Containers panel is left out while it is switched off. **Streaks** (**v1.36.0**) counts, without any setup, how many full days in a row your Inbox ended empty, how many passed without an outage over five minutes among your monitored bookmarks, and how long nextDash has been installed. Each has a bar to its next mark (7, 30, 100 and 365 days; 1, 2 and 3 years), and a shelf of **emblems** shows the marks you have earned, including 100, 500 and 1000 bookmarks. Counting starts the day you update. A day nobody saw, such as one the server was off, neither adds to a streak nor breaks it.

<p align="center"><img src="screenshots/manual.md/18-streaks.jpg" alt="The Streaks card in Config, Overview: Inbox empty, No outage and nextDash, each with its count and a bar to the next mark, and a shelf of emblems" width="520"></p>
<p align="center"><sub>Streaks and emblems in Overview.</sub></p>
- **From nextDash**: four panels. **Latest news**: the three newest posts on nextdash.cc (off with **Behavior → Privacy**). **Version**: *You're running v1.x.y of nextDash*, with links to the full changelog on nextdash.cc/changelog and to this manual on nextdash.cc/docs. **New in nextDash**: the three newest features, each a way into what it changed, with **Show what's new**. Last, a **tip of the day** from Help → Tips, with ‹ › to step through the others.
- **The Version panel** shows up as soon as the update check knows which release you run, also when the posts are switched off. A dot before its title says where you stand: **green** on the newest release, **red** when a newer one is out (a second line then names it, its tag a link to the release on GitHub), and **no dot** when GitHub was not asked or could not be reached. When the check failed, the panel says why ([§25](#the-update-check-fails)). The check is the one under Behavior → Privacy & sync → *Check GitHub for new releases*.

**Help** shows its Getting started, Tips, Configuring and Search tabs in one row and the rest under **More topics**, in groups (Dashboard, Status & checks, Data). It covers Getting started, Tips, Configuring, Appearance, Structure & bookmarks, the **Bookmarks view**, Widgets, Search & keyboard, **Checks & health**, Monitoring, Inbox, **Containers**, Statistics, Data & hosting and Logs. The search above the tabs covers every tab and About. Each topic has a 🔗 button that copies a link to it. A topic about something that can be switched off says whether it is on for you, with a button to the setting. **Tips** lists every keyboard tip, grouped, with its own filter. **Saving a link from anywhere** (Inbox tab) builds a bookmarklet for this install.

**Guided tours.** Eleven tours run over the real page itself: *What has changed*, *First steps*, *The dashboard*, *The keyboard*, *Inbox*, *Bookmarks view*, *Containers*, *Glances*, *Widgets*, *Monitoring* and *Unraid*. Each is short, four to nine steps, and covers the main things; the rest is in Help. Replay any of them from **Behavior → Privacy & sync → Onboarding**, or by name from the command palette; `:changes` opens the first. *What has changed* is the one offered by a card in the corner after an upgrade that moved things: its steps say where things now are, and where a default changed the step hands the old arrangement back in one click. The release notes stay separate (see *What's new* below).

**The dashboard tour.** Thirteen steps with moving drawings, the first of the guide's next steps: the action bar (its buttons and keys, where it docks and how it comes back); pages, categories and bookmarks; the mouse, with the menus of the right button on a bookmark and on a category title; typing to search; two keys to open and Shift to act; edit mode; adding by paste, `+` or the extension; the tag cloud and a view per tag; the Bookmarks, Inbox and Containers views; and making it yours, with the cheat sheet and Help. Replay it from the same Onboarding list or with `:tour`.


<details>
<summary>📷 Screenshot: Config → Help, full page</summary>

<p align="center"><img src="screenshots/manual.md/17-help.jpg" alt="Config, Help on Getting started: the guide's tabs, a Shortcuts PDF link and a filter, the release this install runs with See what's new, and the start of Getting started" width="860"></p>

</details>

<a id="view-tours"></a>

**The view tours.** The Bookmarks view, Containers, the Inbox and Config → Widgets each have a tour of their own, drawn in a window. A **Tour** button beside the **ℹ** at the top of the view plays it. The Bookmarks view tour has five steps: the list and its rail, the three ways to check a link, charts and collection health, alerts, and clearing the backlog. The Containers tour has six: the list, acting on containers, the side panel, updates with a way back, Disk, and settings and alerts. The Inbox tour has four and the Widgets tour four: your widgets in one list, the Add widget picker, Connect and Test, and the Custom widget. **Behavior → Privacy & sync → Onboarding** replays each of them.

<a id="config-tours"></a>

**The Config tours.** Monitoring and Unraid, two sections of Config, have the same kind of tour, played from the **Tour** button above the tabs. The Monitoring tour has five steps: what Checks, Notifications and Schedules are for; Off, Periodic or Monitor per bookmark; what you see when something goes down; how an outage reaches you; and maintenance windows against quiet hours. The Unraid tour has five: one connection for every Unraid widget, the address and the Viewer key, the seven widgets, alerts and statistics, and staying safe.

<p align="center"><img src="screenshots/manual.md/17-monitoring-tour.jpg" alt="The Monitoring tour on its first step, Watching your services, not only your links: a drawing of the three tabs Checks, Notifications and Schedules, and the Next and Skip buttons" width="520"></p>

**About** has three tabs. **Project** says what nextDash is and why it exists, links to the docs, the issues, the changelog, the manual and the maker's site, has a Ko-fi card for those who want to chip in, and ends in a collapsed **Credits and licences** block. **Install** shows the release you run and whether a newer one is out, tiles for pages, categories, bookmarks, widgets, tags, data size, uptime and platform, and **Copy diagnostics**, which puts the facts a bug report asks for on the clipboard. **Copy error report** beside it copies the release and commit, the browser, which switches are on (offline mode, settings on this device, shortcuts with modifiers only, and so on) and the last script errors of this tab, as text for an issue. It holds no addresses and no secrets: every URL in an error is replaced, only the paths of nextDash's own scripts stay. **This tab** (**v1.35.0**), under the tiles, shows how long this visit took to load, how many requests and bytes it needed and its largest file, measured by your browser and kept in it, and lists each refresh timer with how often it runs and the total per minute. **Calmer** doubles those intervals in this browser only and reloads the page; what you have open, such as Containers or a log, keeps its own pace. **Copy figures** puts them on the clipboard. **News & features** lists every post from nextdash.cc, every release and every setting worth switching on, with source filters.

<details>
<summary>📷 Screenshot: Config → About, Project tab</summary>

<p align="center"><img src="screenshots/manual.md/17-about.jpg" alt="Config, About on the Project tab: the nextDash mark with its tagline and links to GitHub, nextdash.cc, Docs, Issues, Changelog and Manual, and the cards Why it exists and Support nextDash with a Ko-fi button" width="860"></p>

</details>

<details>
<summary>📷 Screenshot: Config → About, Install tab</summary>

<p align="center"><img src="screenshots/manual.md/17-about-install.jpg" alt="Config, About on the Install tab: the release this install runs, tiles for pages, categories, bookmarks, widgets, tags, data size, uptime and platform, and This tab with the load time, requests, bytes fetched and largest file above the list of what refreshes and how often" width="860"></p>

</details>

<a id="whats-new"></a>

**What's new.** After an upgrade the release notes open once. After that, the **★** button, `:whatsnew`, or *See what's new* under Help open them. Every release newer than the last one you saw opens in full, up to six: the newest with its version as the headline, the others under it marked *unread*, and a line that counts them: *Since your last visit: 3 releases, 9 new and 4 fixed.* Every older release is a row under **Earlier**, opened with a click. A small release can count towards the version number without appearing in this window; the [changelog](CHANGELOG.md) always has everything. With **Check GitHub for new releases** on (Behavior → Privacy & sync), a newer release adds a dot to ★ and a toast.

A release opens with a one-line summary, then its **highlight** in a spotlight: a picture or a short silent recording (a still when motion is turned down), a short title, the explanation and a button to where the change lives. When the release the window opens on marks no highlight, its first new change stands in. The other new changes follow, one row each with their section in front and the detail folded; shortcuts have a block of their own, each key on its own cap; fixes come last, one line each, with the explanation a click away. A row of chips (**All**, **New only** and one per section) narrows what is open. Beside the opening summary, a card says nextDash is made by one person and links to Ko-fi (a one-off gift, no account).

<a id="189-config-keys"></a>

### 18.9 Config keys

| Keys | Action |
|------|--------|
| `,` or `<` | Open config (`Esc` leaves) |
| `0`–`9` | Leave for a page (`0` is the tenth; the Inbox is `Shift + I`) |
| `j` / `k` | Previous / next section |
| `g` / `End` | First / last section |
| Arrows, `Home` / `End` (section rail focused) | Move between sections |
| `Alt + ←/→` or `[` / `]` | Previous / next tab |
| `←` / `→` (tab strip focused) | Move between tabs |
| `↑` / `↓`, `Enter`, `g` / `End` (Structure lists, Bookmarks → Tags) | Move, edit, first / last |
| `/` | Search in Bookmarks; tag filter in Bookmarks → Tags |
| `←` / `→`, `Space` (choice row) | Choose |
| `Home` / `End` (slider) | Minimum / maximum |
| `Ctrl/Cmd + Shift + K` | Find a setting |
| `Escape` | Close a dialog → clear the selection → leave config |

Keys do not fire while you type in a field, except where a list says so. A legend under each tab shows the keys that apply there.

<sub>[↑ Contents](#table-of-contents)</sub>

---

<a id="19-statistics"></a>

## 19. 📊 Statistics

> [!NOTE]
> **In short:** Statistics counts what you have and what you use, worked out from the data on your server.

**Config → Statistics** counts what you have and what you use. Everything is worked out from the data on your server.

<p align="center">
  <img src="screenshots/manual.md/18-statistics.jpg" alt="Config, Statistics, Summary tab: six figures, what needs attention, the cleanup score and charts of use and health" width="860">
</p>
<p align="center"><sub>Statistics: six figures on every tab, then what needs attention and charts.</sub></p>

Every tab opens with a line on what it is about and a row of six figures. Below them the panels stand in two columns, and in one on a narrow window. An **i** beside a panel title explains what it counts.

| Tab | Six figures | Panels |
|---|---|---|
| **Summary** | Bookmarks, healthy share, used in the last 30 days, inbox unread, uptime over 30 days, cleanup score | **Needs attention**: only what is above zero, each line with its button: links not answering (the longest-broken named), a certificate close to expiry or expired, unread inbox items older than 30 days, bookmarks never opened or opened once, and (with Docker or Unraid connected) unhealthy containers, waiting updates, an Unraid disk with errors, disabled, missing, hot or full, and a late automatic backup. **Cleanup score** and what lowers it. **Bookmarks last used, 30 days** and **Healthy share**, each with a link to its own tab |
| **Usage** | Opens all time, used in 30 days, last 48 hours, top 10 share, never opened, opened once | **Bookmarks used over time** (7 days, 30 days, 90 days or 1 year; opens or last used), **When you open bookmarks** (shows from 20 opens), **How concentrated your use is**, **Last opened**, **Times opened**, **Most opened**, **Opened more than last month** and **Opened less than last month**, **Forgotten favourites**, **Most used tags** and **Opens per tag**, **Shortcuts**, **Opens by page**, **How you open bookmarks**, **Finder use** and **Finders** |
| **Collection** | Bookmarks, pages, categories, distinct tags, unique hosts (and how many are self-hosted), without a preview | **Coverage** (with a shortcut, an icon, checking, tags, a note), **Categories: size and use**, **How the collection grew**, **What you save and keep using**, **Age of the collection**, **Top domains**, **Tags per bookmark**, **Bookmarks per page**, **Widgets by kind** and **Widgets per page**, **Beyond bookmarks** (widgets, feeds switched off, import sources, trash, backups), **Cleanup candidates** (untagged, opened once, without an icon, never opened, still on http; *Show* opens them in the Bookmarks view) |
| **Inbox** | Inbox items, unread older than 30 days, oldest unread, backlog over 30 days, converted, time to triage | **Inbox flow per day** (7, 30 or 90 days: added, dealt with, the running backlog), **Where everything went**, **How long unread items have waited**, **Inbox by source**, **How complete the items are**. Lifetime counts live in `data/inbox-stats.json` |
| **Health** | Healthy share, broken, uptime over 30 days, average response, certificates expiring within 30 days, health score | **Status now and over time** (with **Open Health**), **Over the last 90 days**, **Response time per day**, **Certificates**, **Issues by type**, **Archive coverage**, **Notifications**: open alerts and how long they have been down, what is held in quiet hours, push devices, webhooks, the alert service and the last weekly digest |
| **Server** | Containers running, unhealthy, updates waiting, crashes in 30 days, Unraid array used, last backup | **Container trouble and updates** per day, **Most restless**, **Resources now**, **Container memory per day**, **Docker disk**, **Unraid disks**, **Unraid** (parity, VMs, UPS, notices), **Automatic backups** and **Container updates**. A panel without a connection says what is missing and links to where to set it up |

- **Opened more or less than last month** compares the last 30 days with the 30 days before and gives both counts. A difference of one is left out. Until there are two months to compare, the panel says so.
- **Forgotten favourites** are bookmarks you opened five times or more, but not in the last 30 days, with how often and how long ago. Without any, the panel is not there.
- **Opens per tag** counts each open of a bookmark with that tag. A bookmark with two tags counts under both.
- **How you open bookmarks** shows where an open was made (the dashboard, search, Config and so on) and with what (a click, a middle click, a click with a key held, a shortcut key), and **Finder use** how often you used your finders. Both follow the period chosen above the opens chart and cover the whole library. Counting starts with v1.38.0, and only numbers per day are kept, no names or addresses.
- **What you save and keep using** shows, for each of the last twelve months, how many bookmarks you saved and how many of those you opened again 30 days or more later.
- **Over the last 90 days** has the health score, the bookmarks without tags and the monitored ones as small charts, each with the change since the first recorded day. The title gives the number of days there are.
- **Container memory per day** adds up all running containers, averaged per day for 90 days, with the highest reading. It needs the CPU and memory history of the Containers view ([§15](#15-containers)).
- Opens are kept for 400 days per bookmark.
- **Watch feeds** has a tab of its own: the numbers behind [§14.4](#144-managing-it).
- **Showing** narrows every figure to one page. It appears only when there is more than one page. The inbox and the health report cannot be narrowed, and say so. The choice is not remembered.
- Tiles show the direction since last week. A tag or a table row leads to the bookmarks behind it.
- **Stale** follows **count as neglected after** under Config → Bookmarks, the same threshold the Bookmarks view uses.
- Each tab has a 🔗 to copy a link to it.
- At the top: when the figures were worked out, **Refresh**, and **Export CSV** for every tab. The export fetches the inbox and health figures itself, and adds the watched feed figures (feeds watched, items, read share, unread now, errors, and per feed and per day) while Watch feeds is on and follows a feed; otherwise it says `feeds_included,0`.
- A category is counted per page: the same name on two pages is two categories.

<details>
<summary>📷 Screenshot: Statistics, Usage tab, full page</summary>

<p align="center"><img src="screenshots/manual.md/18-usage.jpg" alt="Statistics on its Usage tab: six figures, opens over time with period and measure switches, when you open bookmarks, what you open more or less than last month, opens per tag, how you open bookmarks and finder use" width="860"></p>

</details>

<details>
<summary>📷 Screenshot: Statistics, Collection tab, what you save and keep using</summary>

<p align="center"><img src="screenshots/manual.md/18-keep-using.jpg" alt="The panel What you save and keep using on the Collection tab: per month how many bookmarks were saved and how many of those were still opened later" width="860"></p>

</details>

<details>
<summary>📷 Screenshot: Statistics, Health tab, full page</summary>

<p align="center"><img src="screenshots/manual.md/18-health.jpg" alt="Statistics on its Health tab: six figures, status now and over time, the health score and other figures over the last 90 days, response time per day, uptime per period, and the monitors with the most downtime" width="860"></p>

</details>

<details>
<summary>📷 Screenshot: Statistics, Server tab, full page</summary>

<p align="center"><img src="screenshots/manual.md/18-server.jpg" alt="Statistics on its Server tab: six figures for containers, updates, the Unraid array and backups, then resources now, container memory per day, Unraid disks and the Unraid server" width="860"></p>

</details>

<sub>[↑ Contents](#table-of-contents)</sub>

---

<a id="20-data-backups-and-import"></a>

## 20. 📦 Data, backups and import

> [!NOTE]
> **In short:** back up everything or restore a backup, import and export bookmarks, feed in links from other services, set up webhooks, and keep or empty the trash. Reset is here too.

**Config → Data & backups** has six tabs.

<a id="201-backups-data"></a>

### 20.1 Backups & data

**Backups & data** reads top to bottom. At the top a status says *Your data is backed up*, *No backup yet*, or that the last automatic run failed (it then turns red), with **Back up now** and **Download** beside it and four figures under it: how many backups are stored, the size of the newest, what they take on disk and the bookmarks in it. Under that come three groups (**Protect**, **Restore** and **Move**), and nothing is folded away. An **ℹ** beside a control explains it.

- **Download**: a ZIP of everything, to your computer.
- **Back up now**: stores one on the server.
- **Protect → Create a backup automatically** and **How often**: every day, week (default), two weeks or month. A run happens whenever the newest backup is older than that, so frequent restarts do not skip it. They are kept in generations: the newest three, plus the newest of each of the last 4 weeks and 6 months, so a mistake noticed late still has a backup from before it. `NEXTDASH_AUTO_BACKUP_KEEP` (1–50) changes the three and `NEXTDASH_AUTO_BACKUP_DIR` (an absolute path) stores them elsewhere. The default place is `data/auto-backups/`, which is left out of backups. The panel names the directory it is actually using, and warns when that is inside the data directory, because backups kept there are lost with the thing they back up.
  - **A backup with far fewer bookmarks** than the last full one (under 80% of it, and at least 10 fewer) is kept apart: the newest three of those are kept besides the others, and they never push a full one out. Its row in the list says *far fewer bookmarks*, and the bell ([§4](#the-notifications-bell)) has a quiet row: *The newest backup has 120 bookmarks; the last full one had 900.* **That is right** says the deletion was meant, and from then on that backup is the one later ones are compared with; **Backups** opens this panel to restore the full one. A backup that cannot be read is never removed by the rotation.
- **What a backup carries** (two switches under **Protect**): a backup holds the whole data directory: bookmarks, pages, categories, finders, the inbox, settings, custom themes, check history, streaks, icons and uploads, and the images held or skipped in the Containers view. Two switches decide the rest:
  - **Local copies of pages**: the largest part of a backup.
  - **Tokens and passwords**: source tokens, stored sign-ins, webhook keys, the Containers view's GitHub token, the Unraid and Brave keys, the assistant's keys, and the secrets in the alert settings (the alert address with its bot token, Pushover's keys, the archive keys and the iCal address). Without them, those settings go into the backup blanked, and restoring it keeps the ones in use. With them in, a restore needs nothing typed again, and the ZIP itself becomes a secret. They are written back with owner-only permissions.
- The assistant's conversations travel in every backup, whatever the two switches say.
- Left out on purpose: cached previews and pictures, the health cache, and browser push subscriptions, which are all rebuilt or re-registered after a restore. The Containers view's timeline, update history, disk sizes and logs stay out too: they belong to the Docker host, not to the data.
- **Move → Emergency page** (**v1.35.0**): **Download emergency page** gives one HTML file with every link, address and note, grouped by page and category, with a search box. It opens without nextDash, which is when the router's or the NAS's address is wanted, and prints from the browser (`Ctrl/Cmd + P`; what you searched for is what prints). A fresh copy, `nextdash-emergency.html`, is written beside the stored backups after each of them, except after one that holds far fewer bookmarks. Passwords in an address and parameters that look like tokens are taken out; notes go in as written, so keep the file as private as they are.
- An archive is written to disk as it is made, so a backup does not have to fit in memory.
- **Restore → Stored backups**: each with its age, size and contents (*1.7 MB · 412 bookmarks on 5 pages*), and **Download**, **Restore** and **Delete**. **Download all** saves them all.
- **Restore → From a file** → **Import backup…**: restores a ZIP.

<p align="center"><img src="screenshots/manual.md/19-data-folder.svg" alt="The data folder holds plain files such as bookmarks.json, inbox.json and settings.json. In three groups: what every backup carries, what travels only if you switch on local copies of pages or tokens and passwords, and what is never in a backup, such as cached previews, the health cache and push subscriptions. Below it, deleted items wait 30 days in the trash, and browsers are served only the icons folder" width="720"></p>
<p align="center"><sub>What is in the data folder, and what a backup does and does not take along.</sub></p>

**Restoring** replaces all current data. First, nextDash checks the archive and writes a backup of the current data, so a restore can be undone. An archive without any bookmark page is refused. So is one over 1 GiB in total, with a file over 64 MB or with more than 50,000 entries (the page captures nextDash writes itself do not count towards the total). The import is atomic. A ZIP without `finders.json` or `health-history.json` leaves your current ones in place. Bookmarks with an invalid address are skipped and counted; the imported `settings.json` decides whether local addresses are allowed.

> In Docker, keep `data/` on a mounted volume, or automatic backups are lost with the container.

<a id="import-and-export-bookmarks"></a>

A CSV import reads the **Page** column the export writes: each bookmark goes back onto the page it names, and the rest, a page this install does not have among them, land on the current page. No page is made for an unknown name.

**Bring things in** is the top group of the tab. It shows a card for each kind of file you can import, with the file type, the services it covers, and what comes along (a green chip) and what does not (a grey one). The button on a card, **Choose a file…**, is the same one as in the table below.

| Card | File | Covers | Comes along |
|---|---|---|---|
| **A browser** | `.html` | Chrome, Firefox, Safari, Edge, Brave | Links, folders, dates |
| **A bookmark service** | `.html` | Pocket, Pinboard, Raindrop, linkding, Shiori, Linkwarden, Karakeep | Links, tags, notes |
| **Another dashboard** | `.yaml`, `.yml` | Homepage, Dashy, Homer | Links, groups; not widgets, not keys |
| **A spreadsheet** | `.csv` | Columns: name, URL, category, page, tags, notes, shortcut | Links, tags, notes, shortcuts, pages |
| **Settings** | `.json` | Exported from another nextDash | Settings; not bookmarks |
| **A nextDash backup** | `.zip` | A full backup of everything | Everything; replaces what is here |

Links are counted first, then you choose where they go: this page, a new page, or the inbox. Links you already have are skipped.

**Another dashboard.** Pick the configuration file of a Homepage (`services.yaml` or `bookmarks.yaml`), Dashy (`conf.yml`) or Homer (`config.yml`). nextDash reads each service or link as a bookmark with its name, address and group, and each group becomes a category; a group inside a group becomes a category named after the inner group. Widgets, themes, colour schemes and API keys are not read, so no credential leaves the file. Add widgets afterwards under Config → Widgets. A file that is too large or too deeply nested is refused as a whole.

**Move → Bookmarks** (import and export, below the import cards):

| Button | What it does |
|---|---|
| **Import browser bookmarks…** | Reads the HTML file every browser exports (and Pocket, Pinboard, Raindrop, linkding, Shiori, Linkwarden and Karakeep), or a Homepage, Dashy or Homer configuration (`.yaml`). Shows a preview (*12 new, 3 conflicts*), then asks where the bookmarks go: **Onto the dashboard** (on the current page), **On a new page** (a page of its own called *Imported*, or *Imported 2* when that name is taken, so what is on the current page stays as it is) or **Into the inbox first**, to sort them one by one (folders then become tags, and links the dashboard already holds are skipped). Each answer says how many it would add and skip. Folders become categories; tags, notes and dates come along; duplicates are skipped; missing icons are fetched afterwards. |
| **Export bookmarks (HTML)** | The same format, for a browser or another tool |
| **Export bookmarks (CSV)** | Name, URL, category, page, shortcut, tags and notes, with translated headers |
| **Import bookmarks (CSV)** | Reads that file back, onto the current page, a new page or into the inbox, with the same question as above. The Quick start guide's **Import a CSV file** asks it too. Columns are matched by name; rows without a URL and existing URLs are skipped. With **Onto the dashboard**, a row whose **Page** names a page here goes back onto that page; the rest, and rows naming a page this install does not have, land on the current page. No page is made for an unknown name. |

**Move → Settings** exports or imports `settings.json` alone. The Unraid server is left out of an import: it is set only under Config → Unraid, so an imported file can never point the saved key at another address.

| Situation | Use |
|---|---|
| Disaster recovery, moving servers | ZIP backup |
| Leaving a browser or read-later tool | Import browser bookmarks |
| Moving from Homepage, Dashy or Homer | Import browser bookmarks, with the configuration file |
| Moving your collection elsewhere | Export bookmarks (HTML) |
| Tidying in a spreadsheet | CSV export and import |
| Links that keep arriving | Sources |

<details>
<summary>📷 Screenshot: Backups &amp; data</summary>

<p align="center"><img src="screenshots/manual.md/19-backups.jpg" alt="Config, Data and backups, Backups and data tab: the status with Back up now and Download, then Protect, Restore with the stored backups and what is kept, Bring things in with a card per kind of file, and Move with the bookmark exports, the emergency page and the settings export" width="860"></p>

</details>

<a id="202-sources"></a>

### 20.2 Sources

A source is a service bookmarks keep arriving from. Each panel asks for its token, where the bookmarks go (**Page to import onto**, and **Category for imported bookmarks**, used only for bookmarks the service files nowhere: folders and collections keep their own names), and offers **import now** and the last result. Every run previews before it writes, and remembers where it got to.

| Source | Needs |
|---|---|
| **GitHub stars** | A personal access token |
| **Raindrop.io** | A test token |
| **Hacker News favorites** | Your username |
| **YouTube channel** | A handle or channel id |
| **Mastodon bookmarks** | An access token from your instance |

nextDash only reads from these services. One import reads a limited number of bookmarks. When a service holds more, a message says so: import again for the rest. Tokens are stored in `sources.json` with owner-only permissions and left out of backups unless you include tokens. The **Sources** widget shows the last result of each.

The **Web Archive** and **Local copies** panels live on this tab too ([§12.6](#126-keeping-a-copy-of-a-page)). In **Local copies**, **Page to save** takes the address of any page you have in hand and **Save a copy…** stores it.

<details>
<summary>📷 Screenshot: Data & backups → Sources, full page</summary>

<p align="center"><img src="screenshots/manual.md/19-sources.jpg" alt="Config, Data and backups on its Sources tab: panels for GitHub stars, Raindrop.io, Hacker News favorites, YouTube channel and Mastodon bookmarks, none of them set up yet" width="860"></p>

</details>

<a id="203-webhooks"></a>

### 20.3 Webhooks

Webhooks tell another program the moment something happens here. Add a receiver with a name and an address and tick its events; nothing ticked means all.

<p align="center"><img src="screenshots/manual.md/19-webhooks.jpg" alt="The Add a receiver panel: a name, the address to post to, the events to send it, Send to this receiver and Save" width="860"></p>
<p align="center"><sub>Adding a receiver: a name, an address and its events.</sub></p>

| Event | When |
|---|---|
| `bookmark.added` | A bookmark is added, from any route but an import |
| `bookmark.updated` | Name, URL, tags, note, category or pin changes |
| `bookmark.deleted` | A bookmark is removed |
| `bookmark.imported` | An import (a CSV, a browser file, a source) added bookmarks: one event with `count`, `skipped`, `invalid`, `pageId` and `pageIds`, not one per link. A receiver that ticked `bookmark.added` gets it too |
| `health.down` | A monitored bookmark stops answering |
| `health.up` | It comes back |
| `health.cert-expiring` | A TLS certificate is about to run out ([§12.4](#124-alerts)) |
| `health.domain-expiring` | A domain registration is about to run out ([§12.4](#124-alerts)) |
| `feed.news` | A watched feed has news ([§14](#14-watch-feeds)) |

An edit of more than 20 bookmarks at once, such as a renamed tag, sends one `bookmark.updated` with `count`, `changed` and `pageIds`. Deleting a page with its bookmarks, or everything, sends one `bookmark.deleted` with `count`, and restoring a page from the trash one `bookmark.added` with `count`. Up to 20 changed bookmarks send an event each.

Every delivery is signed with the [Standard Webhooks](https://www.standardwebhooks.com/) scheme:

```
webhook-id: msg_2b7f…
webhook-timestamp: 1756253400
webhook-signature: v1,K5s0…
```

The signature is HMAC-SHA256 over `{id}.{timestamp}.{payload}`, base64. The signing key is shown once, when you save; afterwards the panel only says a key is set. A key starts with `whsec_` and can be given as it is to the official Standard Webhooks libraries, which sign with its base64-decoded bytes. A key from before that (64 hex characters) keeps working, signed with its text as it is. Keys live in `webhooks.json` with owner-only permissions.

A failed delivery is retried twice and then dropped; a `4xx` is not retried; redirects are not followed. **Send a test** posts one delivery and shows the status. Addresses follow the same rules as bookmark checks, checked when saved and again at delivery. Reading the list of receivers needs the write token.

The MCP endpoint is switched on from this tab as well (see [§24.6](#246-the-mcp-endpoint)).

<a id="204-icons-previews"></a>

### 20.4 Icons & previews

- **Refresh favicons**: never, monthly, weekly or on every load; **Refresh all favicons** now. `:favicons fetch` does the same from the dashboard.
- **Image cache size**: 50, 200 or 500 MB, with the current use. **Remove cached images** empties it.
- **Refresh all link previews** / **Clear all link previews**: the stored titles, descriptions and images. Refreshing is one request per bookmark, shows progress, waits out a rate limit and can be stopped.
- **Forget the scanned keywords**: what *Read their pages* kept for tag suggestions.

**App icons.** Containers and bookmarks to self-hosted apps get the app's own icon from two open icon sets, [dashboard-icons](https://github.com/homarr-labs/dashboard-icons) and [selfh.st/icons](https://selfh.st/icons/). A container is matched by its image and name, a bookmark by its host (a private name such as `sonarr.lan` or `plex.local` included); the icon follows the theme between its light and dark variant. When the sets know an app, its icon is used instead of the site's favicon. An icon you chose or uploaded is never replaced. When the sets know the app but cannot deliver its file, the favicon is fetched after all.

- **Choosing one**: the pencil on a bookmark's icon in the form offers **Choose app icon…** (and up to three suggestions appear under the address); the pencil on the icon in a container's drawer and in the Bookmarks view's side panel offers **Choose app icon…**, **Use letter** and **Automatic**. A chosen icon is copied into `data/icons/` and is then an ordinary icon of yours.
- **Where they come from**: the server fetches the sets' indexes from jsDelivr once a week and each icon on first use, asks for an icon again after a week, keeps at most 3000 per set in `data/icon-sets/` (left out of backups, like cached previews) and serves them itself; the browser never contacts the icon sets. `DISABLE_ICON_SETS=1` switches all of it off. The sets are credited under About.

<a id="205-trash"></a>

### 20.5 Trash

Deleted bookmarks, pages and categories stay in the trash for 30 days, at most 500 entries, unless you change it: **How long it waits** at the top of the tab offers 7, 30, 90 or 365 days or **Forever**, and 100, 500, 1,000, 2,500, 5,000 items or **Unlimited**. Past either limit the oldest go for good; a lower number applies from the next deletion. With both off nothing leaves by itself, and the trash file keeps growing until you empty it. `:trash` opens it. Every route into the trash (the dashboard, the Bookmarks view, `:remove`, single or bulk) lands here.

<p align="center"><img src="screenshots/manual.md/19-trash.jpg" alt="The trash: How long it waits with Keep deleted items on 30 days and Keep at most on 500 items, and under it two deleted bookmarks, each with its address, when it was deleted and from which page, and Restore and Delete forever; then Select all, Restore selected and Empty trash" width="860"></p>
<p align="center"><sub>The trash: restore one, a few, or empty it.</sub></p>

- **Search** by name, URL, tag, category or page.
- **Restore** puts a bookmark back on its page, at its old position.
- A deleted **page** is one entry (*Page · 12 bookmarks*) and comes back with its categories and bookmarks, in its old place.
- A deleted **category** comes back at its old position; its bookmarks were never removed.
- **Restore selected** restores each ticked entry on its own.
- **Delete forever** and **Empty trash** ask first.

A restore that cannot go ahead is refused and the entry stays: a bookmark or category whose page is gone needs that page first, and a page whose place was taken by another page cannot replace it.

<a id="206-reset"></a>

### 20.6 Reset

- **Delete all bookmarks**: keeps pages, categories and settings. Asks once.
- **Reset all data**: deletes pages, categories, bookmarks, finders, settings, custom themes, uploads, icons and caches, and brings back the example bookmarks and default settings. Asks twice; you type **RESET** (or the word in your language).

> [!WARNING]
> Neither can be undone. Make a backup first.

<sub>[↑ Contents](#table-of-contents)</sub>

---

<a id="21-logs"></a>

## 21. 📜 Logs

> [!NOTE]
> **In short:** Logs shows what the server has been doing, without shell access, and keeps an activity trail, a machine-readable record of the events you choose.

**Config → Logs** has two tabs.

<a id="211-server-logs"></a>

### 21.1 Server logs

What the server has been doing (background jobs, imports, checks and every request), without shell access. Tiles show the number of lines, warnings and errors, and how long lines are kept; they stay out of the way until the log has a line.

<p align="center"><img src="screenshots/manual.md/20-server-logs.jpg" alt="The Server log panel: Show, a line filter, Follow, Record server log, refresh, Copy, Download, Clear and settings, a note on what is recorded, and numbered request lines with their times, one 404 in amber" width="860"></p>
<p align="center"><sub>The server log while it records; a 404 stands out in amber.</sub></p>

```
INFO   health   checked 110 bookmarks, 2 failed, 1.4s
WARN   archive  dash.example could not be saved: the page is behind a login
ERROR  store    bookmarks.json could not be written: no space left on device
```

| Control | What it does |
|---|---|
| **Record server log** (toolbar) | Off by default. While off, nothing is captured and nothing is written. Turning it off keeps what was collected. |
| **Detail level** | **Quiet** (problems only), **Normal** (default) or **Verbose** (every step). Applies to the next line, here and in `docker logs`, without a restart. |
| **Show** | Everything, warnings & errors, errors only, or activity only. Only changes what you see; a note says which level is recording. |
| **Search** | On the message and the component, across the whole log |
| **Keep the log** | By age (1 hour to 30 days, or until cleared) or by number of lines (100–5000); one or the other |
| **Refresh** | Off, or every 2, 5, 15 or 30 seconds while the tab is open |
| **Follow** | Keeps the newest line in view until you scroll up |
| **Copy** / **Download** | The lines to the clipboard, or the log as a `.log` file |
| **Clear** | Empties the log and deletes `server.log` and its rotated copies. Asks first. |

Every line carries its own sequence number from the server. With **Refresh** off, a note says the view does not update by itself; press ↻ for the newest lines.

Lines are kept in memory and in `server.log` in the data directory (2 MB, two rotated copies). The same lines go to stderr.

> Anyone who can open config can read this log, including full webhook addresses where they were logged.

<details>
<summary>📷 Screenshot: Logs → Server logs, full page</summary>

<p align="center"><img src="screenshots/manual.md/20-server-logs-full.jpg" alt="Config, Logs on Server logs: tiles for lines, warnings and errors, then the Server log panel with its controls, the note that the view does not refresh by itself, and the first request lines" width="860"></p>

</details>

<a id="212-activity-trail"></a>

### 21.2 Activity trail

The activity trail is a machine-readable record (one JSON line per event) kept apart from the readable log. **Logs → Activity trail** chooses what goes in.

| Group | Channels |
|---|---|
| **Changes** | Changes, Check results, Refused access, Health rounds, Imports, Feed polls, Saved copies, Backups, Failed writes, Widget requests, Alerts sent |
| **Usage** | Bookmarks opened, Searches, Keyboard shortcuts, Navigation, Dashboard loads |
| **Client** | Browser errors |

**Changes** and **Check results** are on by default; the rest are off. **Open detail** sets what a *bookmark opened* record holds: *Off* (just the open), *Basic* (how it was opened, the default) or *Full* (also its rank in the results and the wait). **Reset panel** restores the defaults.

```text
{"ts":"2026-07-03T12:00:00Z","event":"bookmark.add","pageId":1,"name":"GitHub","url":"https://github.com","source":"dashboard"}
```

The trail goes to the server log buffer (visible with **Show → Activity only** while collecting) and, with `NEXTDASH_ACTIVITY_LOG_PERSIST=1`, to `activity.log`. The container log gets a readable sentence for the same event. Verbose lines never enter the trail.

Environment variables set the same things for the whole server; a choice made in the app wins over them:

```bash
NEXTDASH_ACTIVITY_LOG=mutate,status,security      # channels, or off
NEXTDASH_ACTIVITY_LOG_PERSIST=1                    # write data/activity.log
NEXTDASH_ACTIVITY_LOG_FILE=/path/to/activity.log
NEXTDASH_ACTIVITY_LOG_FORMAT=json                  # text (default) or json on stdout
NEXTDASH_ACTIVITY_LOG_URLS=host                    # full (default), host or off
NEXTDASH_ACTIVITY_LOG_SAMPLE=open=0.1,keys=0.25    # sampling per channel
NEXTDASH_ACTIVITY_LOG_MAX_AGE_DAYS=30              # delete old rotated files
NEXTDASH_ACTIVITY_OPEN_DETAIL=basic                # off, basic or full
NEXTDASH_LOG_LEVEL=info                            # error, warn, info or debug
```

Channel names: `mutate`, `status`, `security`, `health`, `sources`, `feeds`, `archive`, `backup`, `store`, `widgets`, `notify`, `open`, `search`, `keys`, `nav`, `session`, `clienterror`. Status checks for the same URL and result are logged once per ten minutes. URLs and searches can appear in the trail; treat the files as private.

<details>
<summary>📷 Screenshot: the activity trail channels</summary>

<p align="center"><img src="screenshots/manual.md/20-activity-trail.jpg" alt="Config, Logs, Activity trail tab: checkboxes for Changes, Usage and Client channels" width="860"></p>

</details>

<sub>[↑ Contents](#table-of-contents)</sub>

---

<a id="22-browser-extension-and-capture"></a>

## 22. 🔌 Browser extension and capture

> [!NOTE]
> **In short:** the extension saves the current tab to a page or the inbox, and finds your bookmarks from any tab. Without it, the share sheet, a bookmarklet and a `/add` address do the same.

<a id="221-the-extension"></a>

### 22.1 The extension

The **nextDash Bookmark Saver** in `extension/` saves the current tab to a page or to the inbox, and searches the bookmarks you have. It runs in Chrome and other Chromium browsers, and in Firefox 140 or later.

**Install in Chrome or Chromium:** open [nextDash Bookmark Saver](https://chromewebstore.google.com/detail/nextdash-bookmark-saver/jpgmhccpiikhmbfljlflbnpjmdjcimip) in the Chrome Web Store and click **Add to Chrome**. The same page works for Edge, Brave, Vivaldi and other Chromium browsers; Edge may ask you to allow extensions from other stores first. The browser updates it by itself. If you loaded the extension by hand before, remove that one on `chrome://extensions/` and enter your server address again in the new one: the browser sees them as two extensions. To try a build of your own, see [`extension/README.md`](extension/README.md#trying-the-chromium-build).

**Install in Firefox:** open [nextDash Bookmark Saver](https://addons.mozilla.org/firefox/addon/nextdash-bookmark-saver/) on addons.mozilla.org and click **Add to Firefox**. It needs Firefox 140 or later on a computer; there is no version for Android. Firefox keeps it after a restart and updates it by itself. If you loaded the extension by hand before, remove that one first. To try a build of your own, see [`extension/README.md`](extension/README.md#trying-the-firefox-build).

**Set up:** extension icon → **Settings** → your nextDash address, the write token if the server has one, and a default page. When you save, the browser asks to let the extension reach that address; it asks for no other site. If it has no access, for example after an update, the toolbar button shows **?** and the popup has **Allow access**.

**Save:**

- The title and URL are filled in. Add a shortcut (empty = a suggested free letter), a page and category, tags and a note, and save, or press **Save to Inbox**.
- An address you already have on another page is reported, and you can save it there as well. On the same page a second copy is refused.
- After saving: **Open in nextDash** or **Open Inbox in nextDash**. An open dashboard tab refreshes itself.
- **Right-click** a page or link → *Save to nextDash* or *Save to nextDash Inbox*.
- **Keyboard**: `Ctrl/Cmd + Shift + Y` saves as a bookmark, `Ctrl/Cmd + Shift + U` to the inbox; on Linux `Alt + Shift + Y` and `Alt + Shift + U`.
- **What happened**: after a shortcut or right-click save, a short message on the page says it: *Saved to Work → Tools*, *Already there*, *Server not reachable*, *Not allowed*. The icon badge reports **+** saved, **D** already there, **?** not set up or not allowed yet, **!** failed. On pages that take no script, open the popup within a minute to read the message.

**Find:**

- **In the popup**: the search field at the top has the cursor when the popup opens. `Alt + Shift + F` opens the popup from any page. Names, addresses, tags, notes and descriptions are searched, and each result shows its page and category. `↑` / `↓` choose, `Enter` opens in this tab, `Ctrl/Cmd + Enter` in a new one, and `Escape` brings the save form back as you left it.
- **In the address bar**: type `nd`, a space and a few letters for up to six suggestions. Choose one, or press `Enter` for the best match. Without a match your dashboard opens.
- **In a sidebar** (Firefox): your pages with their categories, and Unsorted at the bottom; typing searches. A click opens in this tab, `Ctrl/Cmd` + click or the middle button in a new one. Open it with **Open sidebar** in the popup.
- **Typos**: with fewer than five results, names, sites and tags that are one or two letters off are listed under *Did you mean*.
- **Server away**: the extension keeps a copy of your bookmarks in the browser, so searching goes on and a line says when the copy was last updated. Choosing another server drops the copy.
- What you open here counts as an open in nextDash.

**Light or dark:** Settings → **Appearance** follows the browser, or keeps the popup and the sidebar light or dark.

<p align="center"><img src="screenshots/manual.md/21-extension-search.jpg" alt="The extension's popup with a word in the search field and the matching bookmarks below it, each with its page and category" width="400"></p>
<p align="center"><sub>Searching from the toolbar button.</sub></p>

<p align="center"><img src="screenshots/manual.md/21-extension-sidebar.jpg" alt="The extension's sidebar in Firefox: a search field, and the pages with their categories and the number of bookmarks in each" width="400"></p>
<p align="center"><sub>The sidebar: your pages next to the site you are reading.</sub></p>

The extension needs no CORS setting: its origin is always allowed. Errors: **401** wrong or missing write token, **403** origin not allowed, **409** shortcut already used on that page.

<p align="center"><img src="screenshots/manual.md/21-capture-flow.svg" alt="A page in your browser is saved by the extension, which sends it to your nextDash server with the write token, to a page and category as a bookmark or to the inbox. Below, the keys, the icon badges plus, D, question mark and exclamation mark, and the errors 401, 403 and 409. Small dots travel along the arrows" width="720"></p>
<p align="center"><sub>From a tab to your server.</sub></p>

<a id="222-capture-without-the-extension"></a>

### 22.2 Capture without the extension

**From a phone.** Install nextDash as an app and it appears in the share sheet. Sharing a link saves it to the inbox and opens nextDash. Android sometimes sends the address inside the text; it is found either way. On iPhone, use the Apple Shortcut in `integrations/`, because Safari does not support the app's share target.

**From any browser.** **Config → Help → Inbox → Saving a link from anywhere** builds a bookmarklet with this install's address (and capture token). Drag it to the bookmarks bar.

**From a script or launcher.** One route does it:

```
GET /add?url=<address>&title=<optional title>[&token=<capture token>]
```

It saves to the inbox with the usual duplicate check and answers with a readable page.

Add `tags=a,b` and `note=…` to save them with the link. With **Config → Inbox → Collecting → Let /add save to a page** on (off by default), `page=` takes a page name or number and saves a bookmark there; with a write token set, that request needs the write token. Otherwise the link goes to the inbox and the answer says why.

After a save the page has **Back to the page**, a link to the address you saved, and **Never mind**, which takes that one save back out of the inbox (or off the page it went to). It works once and for two minutes; after that, or when the link was changed or removed in the meantime, the page says *Not undone* and nothing is touched. The button sends a form with a one-time key only that page was given, so a link or another site cannot remove anything.

```sh
curl -s --get --data-urlencode "url=https://example.com/article" \
     --data-urlencode "title=An article" \
     https://nextdash.example.com/add >/dev/null
```

Use `--data-urlencode`: an address with its own `?a=1&b=2` breaks a hand-built query.

[`integrations/`](integrations/) holds a shell script (`nextdash-add <url> [title]`), two Raycast commands, a Dropzone action, a Ulauncher extension, an Alfred workflow to import (`nd <url>`, `ndtab` for the front tab), and the steps for an Apple Shortcut. They read `NEXTDASH_URL` (default `http://localhost:8080`) and `NEXTDASH_TOKEN`. See [`integrations/README.md`](integrations/README.md).

**Tokens.** With no write token set, capture is open like everything else. With one set, `/add` and the share route need a token in the address: the write token, or better `NEXTDASH_CAPTURE_TOKEN`, which opens capture and nothing else.

<sub>[↑ Contents](#table-of-contents)</sub>

---

<a id="23-phones-tablets-and-the-installed-app"></a>

## 23. 📱 Phones, tablets and the installed app

> [!NOTE]
> **In short:** on a phone nextDash has its own way around: a tab bar with Home, Search, Inbox, Status and More, a Status screen that can pause notifications, and a short menu when you press and hold a bookmark. Add it to the home screen to install it as an app and share links to it.

nextDash adapts to touch screens (a touch device without a hover pointer) rather than to window width alone. A tablet keeps the desktop layout; the phone layout below is for a phone.

<p align="center"><img src="screenshots/manual.md/22-phone.jpg" alt="The dashboard on a phone: one column with the page name, the Today and Health categories, a round + button and the tab bar at the bottom" width="300"> <img src="screenshots/manual.md/22-phone-bookmarks.jpg" alt="The Bookmarks view on a phone: the header band, the search, a Filters button for the rail, Group and Sort, and the list of bookmarks with their scores" width="300"></p>
<p align="center"><sub>The dashboard in one column, and the Bookmarks view with its rail behind <b>Filters</b>.</sub></p>

<a id="the-tab-bar"></a>

### 23.1 The tab bar

On a phone the footer with search and add is replaced by a bar with five tabs. **Inbox** and **Status** carry a counter: unread inbox items, and services that are down or failing their check. A round **+** button on the grid keeps the old way to add a bookmark.

| Tab | What it opens |
|---|---|
| **Home** | The start screen: a big search field and one line about your services, or an *is everything fine?* card with search below it ([Start screen](#the-start-screen)) |
| **Search** | A compact search sheet ([Search on a phone](#search-on-a-phone)) |
| **Inbox** | The Inbox, with 44 px targets for a thumb |
| **Status** | Every monitored bookmark with its state, the news of watched feeds and the pause for notifications |
| **More** | Quick settings (including a Watch feeds switch), the start screen choice, a guide to what works on a phone, and a link to send yourself |

<a id="the-start-screen"></a>

**The start screen.** Home opens in one of two ways, chosen in **More** (or under **Config → Behavior → General → On phones and tablets → Phone start screen**). **Search first** (the default) puts a large search field on top with one line about your services and your recently opened bookmarks as chips. **Status first** puts a card on top, *11 of 11 fine* with a meter, and search below it. The choice is per device: it follows the device-specific settings, so your phone and your computer need not agree.

<p align="center"><img src="screenshots/manual.md/23-phone-home-search.jpg" alt="The phone start screen with search first: the page name, a search field, chips of recently opened bookmarks, a green line All services fine, the Today category and the tab bar" width="300"> <img src="screenshots/manual.md/23-phone-home-status.jpg" alt="The phone start screen with status first: a card Services 11 of 11 fine with a green meter, a search field below it, then the Today category and the tab bar" width="300"></p>
<p align="center"><sub>The two start screens: search first, and status first.</sub></p>

<a id="search-on-a-phone"></a>

**Search on a phone.** The **Search** tab opens a sheet over the page with a real field (it takes the keyboard and its Search key), the modes as a row of chips (everything, `:` commands, `!` finders, `#` tags) and bigger result rows, with a close button because a phone has no `Escape`. The tab bar stays under the sheet, so Home, Inbox, Status and More are one tap away (another tab closes search), and it lifts above the keyboard while you type. Search is loaded with the bar, so the tab opens at once. Typing searches bookmark names; the desktop default only matches shortcuts. Letters that match a bookmark shortcut no longer open that bookmark on the way to a longer word: open it with a tap or the Search key. The assistant is not offered on a phone.

<p align="center"><img src="screenshots/manual.md/23-phone-search.jpg" alt="The search sheet on a phone: a field with doc typed in it, the mode chips everything, commands, finders and tags, and grouped results: filters, best matches such as Docker docs, MDN Web Docs and Go Documentation, and further groups" width="300"></p>
<p align="center"><sub>The search sheet, with <code>doc</code> typed in and the tab bar still under it.</sub></p>

<a id="status-and-pause"></a>

**Status.** The Status tab lists every monitored bookmark with a colour: green when it is up, amber when its certificate runs out within 14 days, red when it is down, with the uptime of the last 24 hours or the error. A card shows how many items of the watched feeds are unread and opens the news, because the News button is a desktop control. Tap a row for the short menu, which opens the service or its feed.

**Pausing notifications.** Under the list, **Pause for 1 hour** and **Until tomorrow** (07:00) stop notifications at once. The server holds the alerts the way quiet hours do ([§12](#12-checks-health)) and sums them up afterwards, except what **Always let through** allows, and feed news pushes are skipped. While a pause runs, Status says when it ends and offers **Resume notifications**, and **Config → Monitoring → Schedules** shows the same pause with a **Resume now** button. The same switch is under **Pause notifications** in More.

<p align="center"><img src="screenshots/manual.md/23-phone-status.jpg" alt="The Status screen on a phone: the heading Status, the line Everything is fine, and a list of monitored services such as Docker docs, GitHub and Hacker News, each with a green dot and 100.0% up in 24 h, above the tab bar with Status highlighted" width="300"> <img src="screenshots/manual.md/23-phone-more.jpg" alt="The More screen on a phone: Quick settings with switches for Dark mode, Compact rows, Pause notifications and Watch feeds, a Start screen choice between Search first and Status first, a What works on a phone button and an Only on desktop card with a Send the link to myself button" width="300"></p>
<p align="center"><sub>Status, and More.</sub></p>

**More.** Quick settings has **Dark mode**, **Compact rows** (off goes back to the row height you had), **Pause notifications** and **Watch feeds**. **Watch feeds** off hides what the feeds you follow show on this phone ([§14](#14-watch-feeds)): the feed icon and badge on rows, the preview card's news, the *Watched feeds* card on Status, the bell row and the count in the tab title, and the phone stops fetching the watch list. The feeds stay watched and the server keeps polling them, so a computer and the push notifications are unchanged. The choice is kept in this browser, not on the server. Below come the start screen choice, **What works on a phone** (one screen listing what works on the phone and what needs a desktop; it is also what the cheat sheet opens on a phone) and **Only on desktop**, with **Send the link to myself** to open nextDash on a computer for the rest: Structure, container management, data and backups.

**The quick start waits for a desktop.** On a phone the quick start does not open; Home says to go through it once on a computer first.

**The Inbox.** The header buttons, the filters, the site and sort selects and the search field are 44 px high (the fields with 16 px text, so iOS does not zoom on focus), the tick box has a 44 px target and the small things in a row have a press area around them. The desktop Inbox is as it was.

<p align="center"><img src="screenshots/manual.md/23-phone-inbox.jpg" alt="The Inbox on a phone: the Inbox heading, a Triage button, the filters All 18, Unread 10 and Snoozed 3, the site and sort selects, the search field and the first items, each with a tick box, a title, its site and its age" width="300"> <img src="screenshots/manual.md/23-phone-menu.jpg" alt="The short bookmark menu on a phone, opened by a press and hold on GitHub: Open in new tab, Copy URL, Copy name + URL, Edit, Unpin, Tags, Move to, Watch this feed and Delete" width="300"></p>
<p align="center"><sub>The Inbox, and the short menu of a bookmark.</sub></p>

**The short bookmark menu.** Press and hold a bookmark on the grid, in the Inbox or on the Status screen. The menu holds what a thumb does: open in a new tab, copy, share, edit, pin, tags, move, watch the feed and delete (on Status only the first four and watch). It has no QR code, no checking or network entries, no selecting and no key chips.

**Forms.** The bookmark edit form is a full screen of its own: the header stays on top, **Delete**, **Cancel** and **Save** sit in a bar fixed to the bottom, and the fields between them scroll. Fields are 48 px high with 16 px text. The new-bookmark form has **Cancel** and **Create** only (no **Create + New**, no key hint, and no *New page…* or *New category…* entries: pages and categories are made on a desktop), and only its fields scroll.

**Swiping pages.** With more than one page, a hint under the page name says once that a swipe left or right changes page.

| | Phone | Tablet and desktop |
|---|---|---|
| **Header** | The page name and a **← →** hint: swipe sideways to change page. The clock, the page tabs and the destinations drop away | Full header |
| **Bottom bar** | The tab bar | The action buttons, as configured |
| **Commands and finders** | The `:` and `!` chips in the search sheet | Buttons or keys |
| **Tag filter** | `tag:` in search, or `:tag` | The tag cloud (`/`) |
| **Page filter** | Not offered | `Shift + F` |
| **Preview cards** | Off | As configured |
| **Categories** | One column each | Can spread |
| **Config** | All sections; the section list scrolls sideways | Rail and content side by side |
| **Bookmarks view** | Rail as a drawer, side panel as a sheet | Rail, list and panel |
| **Theme editor** | Read-only | Full |
| **Quick start** | Waits for a desktop | Shown on first visit |
| **Blocks** | Those set to *Everywhere* or *Phone only* | Those set to *Everywhere* or *Desktop only* |

<a id="show-on"></a>

**Show a block on desktop only or on the phone only.** A category, widget or collection has a **Show on** choice: *Everywhere*, *Desktop only* or *Phone only* (a tablet counts as a desktop). Set it in the edit panel ([§4](#edit-mode)), in the **⋯** menu of the block's header (also on the phone), or without edit mode under **Config → Structure**, where the Categories and Collection sizes lists have a **Show on** column. In edit mode a block hidden on the screen you are on stays on the grid, dimmed and labelled *Hidden on desktop* or *Hidden on phone*, so nothing gets lost. The settings are `visibleOn` and `collectionVisibleOn`.

**On phones and tablets.** Four switches act on a touch screen only; on a computer they change nothing. The first and the start screen are under **Config → Behavior → General → On phones and tablets**, the two that hide notices under **Behavior → Notifications & tips → On phones and tablets**. **Open links in a new tab on phones** (off) opens bookmark and result links in a new tab; without it they open in the same tab, whatever **Open links in a new tab** says. **Hide notifications on phones (errors stay)** (on) keeps the toasts away so nothing covers the page; errors still show. **Hide corner cards on phones** (on) holds back the invitations and reports in the bottom-left corner; they are not dismissed and show again on a computer or when you switch it off. **Phone start screen** chooses what Home opens with ([above](#the-start-screen)).

<a id="touch-gestures"></a>

**Touch gestures:**

| Gesture | Action |
|---|---|
| Press and hold a bookmark | The short menu: open, copy, share, edit, pin, tags, move, watch, delete |
| Drag the grip over a bookmark's icon | Move it; the rest of the row scrolls the page, so a swipe that starts on a row never grabs it |
| Long-press a category header or a widget title | Rename |
| Swipe sideways | Change page |
| Tap search | The search panel, with its mode tabs |

<a id="install-as-an-app"></a>

**Install as an app.** *Add to Home Screen* (or the install button in your browser) uses `/manifest.webmanifest`; the custom title and favicon from Branding are used for the app. Behavior → General shows install steps for your platform. **Long-pressing the installed app's icon** offers shortcuts to **Inbox** (only while the inbox is on), **Health** (the Bookmarks view on the broken ones) and **Config**, besides the dashboard. **Hypr mode** makes a click open the bookmark in a browser tab and then close the app window.

<sub>[↑ Contents](#table-of-contents)</sub>

---
<a id="24-security-and-self-hosting"></a>

## 24. 🔐 Security and self-hosting

> [!NOTE]
> **In short:** nextDash has no user accounts: put it behind a private network or an authenticating proxy. The write token, local-address rules and a short list of what it contacts are covered here.

nextDash has no user accounts. Anyone who can reach the address can read your bookmarks and change them, unless you put something in front of it.

| Setup | When |
|-------|------|
| **Tailscale or another private network** | Access from your own devices only |
| **Reverse proxy with authentication** | Caddy, Traefik or nginx with basic auth, OAuth2 Proxy or SSO |
| **localhost and an SSH tunnel** | A single machine |

**Do not** expose plain HTTP to the internet without authentication.

<a id="241-production-docker"></a>

### 24.1 Production Docker

`docker-compose.prod.yml` mounts only `./data`; CSS and JavaScript are built into the binary. The container starts as root so host Docker hooks can run, then switches to the `nextdash` user (`NEXTDASH_RUN_AS_ROOT=1` keeps root, which is also needed when the Docker socket is `root:root`, as on Docker Desktop). The compose file sets a 512 MB memory limit. For TLS and long-lived static caching in front of the app, use `docker-compose.proxy.yml` with `deploy/Caddyfile`.

A reasonable environment for a LAN or VPS:

```yaml
environment:
  - PORT=8080
  - NEXTDASH_WRITE_TOKEN=change-me-to-a-long-random-string
  - NEXTDASH_CORS_ORIGINS=https://dash.example.com
  - NEXTDASH_ACTIVITY_LOG=mutate,status,security
  - NEXTDASH_ACTIVITY_LOG_PERSIST=1
  # Optional:
  # - NEXTDASH_OUTBOUND_REQUESTS_PER_MIN=120
  # - NEXTDASH_SSRF_API_RATE_PER_MIN=60
  # - NEXTDASH_STATUS_PING_RATE_PER_MIN=300
  # - NEXTDASH_TRUSTED_PROXIES=10.0.0.0/8
  # - NEXTDASH_CSP=off
  # - NEXTDASH_DISABLE_PREFETCH=1
  # Containers view — add these only once you also mount the Docker socket:
  # - NEXTDASH_DOCKER_CONTROL=1
```

Before it listens, the server checks that `PORT` is valid and that the data directory can be created and written; otherwise it stops with a clear error. The full list of environment variables is in the [README](README.md#environment-variables-reference).

**Files on disk.** `settings.json`, automatic backups, the emergency page and the files that hold keys are readable by nextDash's own user only (`0600`), because they hold tokens and private addresses.

<a id="242-the-write-token"></a>

### 24.2 The write token

Set `NEXTDASH_WRITE_TOKEN` and every write or destructive API call (saves, imports, deletes, uploads, resets, backups, retests, preview fetches, container actions) needs the header `X-NextDash-Token`. The dashboard supplies it automatically for pages served by the same install. Unset, nothing needs a token.

> [!WARNING]
> The token is not a login. Every browser that opens nextDash receives it, so anyone who can reach the address can still read and change everything. Keep nextDash behind a private network or a proxy that asks who you are.

**What it stops, and what it does not.** The dashboard gets the token from the page it loads, so every browser that opens nextDash has it. The token keeps out requests that do not come from that page: another website firing requests at your network from a tab you have open, and scripts or scanners that only know the address. It does not keep out a person who can open the dashboard. That is what Tailscale or a reverse proxy with authentication is for. With container actions on, put one in front.

**Choosing one.** Use a long random string, such as the output of `openssl rand -hex 32`. At startup the server logs a warning when `NEXTDASH_WRITE_TOKEN` or `NEXTDASH_CAPTURE_TOKEN` is shorter than 16 characters or still one of the example values from these docs. It still starts.

Read-only routes (bookmarks, settings, the health list, ping) stay open, with two exceptions: without the token, settings come back without the stored keys and tokens (the archive keys, the Pushover token and user key, the alert URL), and the server log needs it. The dashboard reads both with the token. The extension stores the token under **Settings → Write token**. `GET /api/backup` and the automatic-backup routes need the token, because a backup is the whole library.

<p align="center"><img src="screenshots/manual.md/23-write-token.svg" alt="With a write token set, a request that only reads, bookmarks, settings without stored keys, the health list, ping and the icons folder, goes through. A request that writes, imports, deletes, uploads, resets, retests, fetches previews, acts on containers, takes a backup, reads the server log or the stored keys and tokens needs the X-NextDash-Token header. A request without it stops at the gate and one with it passes. The dashboard supplies the token itself, so it is not a login" width="720"></p>
<p align="center"><sub>What the write token gates.</sub></p>

**The data directory is not served.** Only `data/icons/` and an uploaded favicon or font are published, with a long cache lifetime. Settings, bookmark files, the inbox, the trash and stored backups are reachable only through the API.

`NEXTDASH_CAPTURE_TOKEN` opens only the two capture routes ([§22.2](#222-capture-without-the-extension)).

**Which names may open it.** With a write token set, nextDash also refuses a request that names a host it does not know, since a page on another domain could otherwise point its own name at your address and hand itself the token. An IP address, `localhost`, a name without dots and the private endings `.local`, `.lan`, `.home.arpa`, `.internal` and `.ts.net` always pass. For a public name (your domain behind a reverse proxy), list it in `NEXTDASH_ALLOWED_HOSTS`, comma-separated; `*.example.com` allows every subdomain and `*` turns the check off. A request that is refused gets *Host not allowed* (status 421) and the reason is in the log. Status pages under `/s/` are not checked, and without a write token nothing is.

```bash
NEXTDASH_ALLOWED_HOSTS=dash.example.com, *.example.org
```

<a id="243-local-addresses-and-outgoing-requests"></a>

### 24.3 Local addresses and outgoing requests

**Allow localhost & private-network bookmarks** (Behavior → General) is on by default. Turn it off when nextDash is reachable on a shared network.

With it off, the server's pings, previews, icon downloads, redirect detection, alerts and webhooks only reach public hosts. Redirects are only followed to hosts that pass the same rule. Addresses are checked again when the connection is made, and a resolved public address is pinned for about two minutes, so a host name cannot switch to a private address in between (DNS rebinding).

**Rate limits** apply per client to the requests the server makes for you:

```bash
NEXTDASH_OUTBOUND_REQUESTS_PER_MIN=120   # previews, pings, favicons, redirect detection
NEXTDASH_SSRF_API_RATE_PER_MIN=60        # /api/bookmark-preview, icon uploads, archives, /api/health/check-url, alert tests
NEXTDASH_STATUS_PING_RATE_PER_MIN=300    # /api/ping, the browser's own status checks
```

Above the limit the API answers **429**, and the `security` channel records it. Network checks and one-off tests ([§11.14](#1114-the-tests-tab-network-checks)) go through the same address rule and add their own limit: six one-off tests a minute per client.

**Who a request is counted against.** By default, the address the connection comes from. Behind a reverse proxy that is the proxy for everyone, so the limits are shared by every reader. This is deliberate: `X-Forwarded-For` can be set by anyone, and believing it would let a client hand itself a fresh allowance simply by inventing a new value. Name your proxy to have the header believed:

```bash
NEXTDASH_TRUSTED_PROXIES=10.0.0.0/8, 192.168.1.5   # addresses and ranges, comma-separated
```

Only a request arriving from one of these is taken at its word, and only its first `X-Forwarded-For` entry (the client the proxy saw) is used.

<a id="244-cors"></a>

### 24.4 CORS

By default only a browser extension's origin (`chrome-extension://…`, `moz-extension://…`, `safari-web-extension://…`) receives `Access-Control-Allow-Origin`. Any other web page cannot read the API.

`NEXTDASH_CORS_ORIGINS` is a comma-separated allowlist for pages of your own. Extension origins never need an entry. `*` answers every origin.

```bash
NEXTDASH_CORS_ORIGINS=https://dash.example.com
```

<a id="245-content-security-policy"></a>

### 24.5 Content-Security-Policy

HTML pages send a strict Content-Security-Policy. `NEXTDASH_CSP=off` switches it off when a proxy or integration requires that.

<a id="246-the-mcp-endpoint"></a>

### 24.6 The MCP endpoint

nextDash can answer MCP clients (the Model Context Protocol) at `/mcp`, for example `http://your-host:8080/mcp`. It is off until you tick **Answer MCP clients at this address** under **Data & backups → Webhooks → MCP access**, which then shows the address. Under it are six group switches, all off until you tick them:

<p align="center"><img src="screenshots/manual.md/23-mcp-access.jpg" alt="The MCP access panel under Data & backups, Webhooks: the switch Answer MCP clients at this address ticked with its address, and four group switches: Bookmarks edit and delete and Containers control off, Health and Inbox read and Containers read on" width="640"></p>
<p align="center"><sub>MCP access: the endpoint switch, its address and the tool groups.</sub></p>

| Tool | What it does | Group |
|---|---|---|
| `search_bookmarks` | Search by name, URL, tag or note; each result names its page and category; 20 by default, at most 100, with `truncated` when more match | Always on |
| `get_bookmark` | Everything stored about one bookmark, with its usage (opens, last opened, added); with *Health and Inbox: read* on also its health (status, score, reasons, flags, last check) and monitoring (interval, uptime, response time), and with *Containers: read* on the container linked to it | Always on |
| `list_tags` | Every tag with its count | Always on |
| `list_pages` | The pages with their categories and ids | Always on |
| `add_bookmark` | Add a bookmark, with the usual duplicate check | Always on |
| `update_bookmark` | Change a name or note, add or remove tags | *Bookmarks: edit and delete* |
| `move_bookmark` | Move to another page or category; refused when the target page already holds the URL | *Bookmarks: edit and delete* |
| `delete_bookmark` | Delete a bookmark; it goes to the Trash, where you can restore it | *Bookmarks: edit and delete* |
| `create_category`, `rename_category` | Add a category to a page, or rename one | *Bookmarks: edit and delete* |
| `get_health_summary` | Counts from the last link checks, the average health score and how many bookmarks fall in each score range; it does not run a check | *Health and Inbox: read* |
| `list_health_issues` | Bookmarks that are down or whose certificate is due to expire, each with its score, reasons and flags; filter by `status`, `max_score` or `flag` (the last two look at every bookmark) and sort by score, how long it has failed or name; 25 by default, at most 100, with `total` and `truncated` | *Health and Inbox: read* |
| `query_bookmarks` | Filter, sort, count and group bookmarks: by words, page, category, tag, status (ok, broken, unknown), score, health flag, monitoring, how long since opened, how often opened, when added, a note, and whether a container is linked; sort by score, name, opens, last opened, added or uptime; `group_by` page, category, tag, status, flag or container link. `total` and the groups count every match, not only the listed ones; 25 by default, at most 100, and with `group_by` `limit` 0 returns only the groups | *Health and Inbox: read* |
| `get_stats` | Statistics over the whole collection: bookmarks per page, per category and the 20 commonest tags; health (the Health view's broken links, monitors down and content failures, and their sum; the average score and score ranges over every bookmark in the report, checked or not; a count per flag, certificates due, duplicates, unused); monitoring (monitors down as the header counts them) and pooled uptime; opens, and bookmarks never opened (leaving out those told to ignore *unused*, as the weekly digest does); the daily health trend (30 days by default, `trend_days` up to 365, about 90 are kept); and container totals (running, `not_running`, a count per state, with updates, linked) when *Containers: read* is on; the `inbox` block (added, promoted, deleted and kept since a date, the average time to triage, the count per source, the items waiting now and the last `trend_days` days of daily activity) and the `trash` block (items, a count per kind, the oldest and newest deletion time, never what was deleted) | *Health and Inbox: read* |
| `get_bookmark_history` | One bookmark's checks per day, found by its URL: checks, how many answered, the uptime ratio and the mean response time, for 30 days by default and at most 90, plus its current score and flags and its open count and last opened (opens are only counted in total, there is no per-day history). A bookmark without recorded checks gets an empty list and a note; a failure is named by its kind | *Health and Inbox: read* |
| `list_inbox` | Unread links in the Inbox, newest first; 25 by default, at most 100, with `truncated` when more exist | *Health and Inbox: read* |
| `list_containers` | The containers with state, image, update availability, the last CPU and memory reading and the bookmark each is linked to (and how: manual, port, subdomain or title), plus a `summary` of linked and unlinked; 50 by default, at most 200, with `truncated` when more exist | *Containers: read* |
| `get_container` | One container's detail, as the Containers view shows it, with the bookmark it is linked to | *Containers: read* |
| `query_containers` | Filter, sort, count and group containers: by state, image, update, whether a bookmark is linked, CPU and memory; sort by name, CPU, memory, uptime or restarts; `group_by` state, image, host (a macvlan or ipvlan container's own LAN address, else the Docker host) or link. Uptime is given as text such as *3d 4h* and in seconds. `total` and `summary` count every container; 50 by default, at most 200 | *Containers: read* |
| `get_container_logs` | The last lines of a log; 100 by default, at most 200 | *Containers: read* |
| `container_action` | Start, stop, restart, pause, unpause, remove, update or rollback one container | *Containers: control* |
| `get_settings_overview` | How this install is configured, as a safe read-only subset (see below) | *Settings overview: read* |
| `run_network_test` | Run one network test now against a bookmark's own host: `tcp`, `ping`, `dns` (with `record` and `resolver`), `tls`, `http` or `json` (`json_path`, `op`, `expect`), or one of its stored checks by `check_id`. Real traffic from the server, rate limited, one test per host at a time, through the address guard. There is no argument for another host or port | *Network tests* |
| `list_net_checks` | The network checks stored on bookmarks with the state each was last in; one bookmark by URL, or every check (50 by default, at most 200). Sends nothing | *Network tests* |
| `get_net_check` | One check with its settings, state, uptime over 24 hours, 7 and 30 days, recent incidents and its newest samples (at most 30). Sends nothing | *Network tests* |
| `set_net_check` | Add a check to a bookmark, or change one by `check_id` (fields left out stay as they are). No host argument: a check aims at the bookmark's own host; `port` only for tcp and tls, `path` only for http and json on that host. Refused at six checks per bookmark and at the install-wide ceiling | *Network tests* |
| `delete_net_check` | Delete one check | *Network tests* |
| `get_app_status` | The install itself: version and whether the last update check found a newer one (no check is made for the question), the size of the data folder, how many pages, categories and bookmarks, whether the status page is on and how many monitors it shows, how many bookmark feeds are followed, failing or given up on, and how long the server has been running. Counts, yes/no and versions only | *Settings overview: read* |

Searching, looking up, listing tags and pages, and adding bookmarks are always on while the endpoint is. The container link is the one the Containers view shows: the same steps in the same order, with a link set by hand first, and a bookmark filed on two pages linked on both. For the address your browser has open, which the view also counts as this server, nextDash uses the address the dashboard was last opened on. Without Docker, or with the Containers view off, the tools say so in `notes` instead of failing, and a count they cannot know is marked as unknown rather than given as zero. A failed check is reported only as its kind (*Unreachable*, *Timed out*, an HTTP status or a failed content check), never with its error text, which can repeat the address or quote the expectation; expectations and credentials are never included. Bookmarks in Unsorted are not part of the health report, so they have no health status or score. *Bookmarks: edit and delete* and *Containers: control* are marked **needs write token** in Config.

**Write token.** With `NEXTDASH_WRITE_TOKEN` set, adding, editing, moving and deleting bookmarks and categories, every container action, and running, adding, changing or deleting a network test or check, need it. Container logs need it too, because logs can contain secrets. Container environment variables are never returned. Without a token, the switches are the only gate.

**Settings overview: read** is off by default. With it on, `get_settings_overview` describes your configuration from a fixed list: the health checking and monitoring settings (automatic recheck and its interval, timeouts and retries, monitor emphasis, uptime badges, how many bookmarks ignore which condition, and only *whether* down alerts are configured), the Containers settings (the view, refresh, hidden containers, alerts and their thresholds, automatic updates and their window, resource history, which container is linked to which bookmark by the bookmark's name and page, whether a container has a custom web UI address and its host, and the host address as a host), your pages and their categories with bookmark counts, which features are on (Containers view, Inbox, status page, uptime badges, automatic recheck, analytics), language and theme, and the MCP and assistant switches with the provider, the model, the conversation limits and the server address as a host. It never contains keys, tokens, passwords, webhook or notify addresses, chat ids or user keys, anything from the secrets files, push subscriptions or the write token. The same switch adds `get_app_status`, which holds no addresses or paths either.

The container read tools need the Containers view switched on; **Containers: control** also needs Docker control switched on for the server (`NEXTDASH_DOCKER_CONTROL`); the switch stays greyed out until it is. It acts exactly like the Containers view: nextDash cannot stop, restart, pause, remove or update itself, only a stopped container can be removed, and only one action runs on a container at a time.

**Network tests** is off by default. Switched on, it adds the five network tools: `run_network_test` sends real traffic from the nextDash server, and `set_net_check` and `delete_net_check` change what the server sends on a schedule, which is why they have a switch of their own. A bookmark is named by its URL (and its page when the same URL is filed on several), as in every other tool. No tool takes a host or a port: a test aims at the bookmark's own address or at a check stored on it, so a client cannot turn it into a scanner, and a call that names a host is refused. A test uses the same budget, one-test-per-host rule, address guard and demo block as the Tests tab ([§11.14](#safety-of-network-tests)), and a check made this way uses the bookmark's own credential, never a chosen one. Answers never carry a credential or the address the guard refused.

**Activity log.** Changes made this way show up in the activity log with the source `mcp` and the client's User-Agent. Container actions appear as the usual `docker.<action>` events, also with source `mcp`.

**Which clients.** Claude Desktop and Claude Code can reach nextDash from your LAN. claude.ai, as a custom connector, needs an address it can reach: a public HTTPS one (sign-in with OAuth is not built). Do not put `/mcp` on a public address until sign-in exists: anyone who can reach it can use every tool you switched on, and without a write token that includes the write tools.

It starts closed because it answers questions about every bookmark. The `Origin` of every request is checked against the host it arrived on.

The in-app assistant ([§24.11](#2411-the-assistant)) reads through the same group switches, whether or not this endpoint is switched on. With *Network tests* ticked it can run a test or list and read checks; adding, changing or deleting a check is a change it proposes, and nothing happens until you apply it with a click.

<a id="247-what-nextdash-contacts"></a>

### 24.7 What nextDash contacts

| What | When | Switch |
|---|---|---|
| Your bookmarks' sites | Checks, previews, icons, watched feeds, archives | Per feature |
| Your bookmarks' hosts, and 1.1.1.1 or 8.8.8.8 | Network checks and one-off tests (TCP, Ping, DNS, TLS, HTTP detail, JSON); the two resolvers only for a DNS check set to ask them | Config → Monitoring → Checks → *Network checks on bookmarks*; per check, Planning → Off |
| GitHub Releases API | Once a day, to see whether a newer release exists; with the Containers GitHub token when you set one; a failure is explained in [§25](#the-update-check-fails) | Behavior → Privacy & sync → *Check GitHub for new releases*; `DISABLE_UPDATE_CHECK=true` for the whole server |
| nextdash.cc feed | Every 90 minutes, by the server, for News & features | Behavior → Privacy & sync → *Show posts from nextdash.cc*; `DISABLE_NEWS_FEED=true` |
| Weather and calendar providers | For the header and widgets | Appearance → Date & weather |
| Container image registries and GitHub | Image update checks, when switched on | Config → Containers → Updates |
| Your own services | Custom widgets, webhooks, alerts | Per widget or receiver |
| Your assistant provider (Anthropic, OpenAI or your own server) | Only when you ask a question or press Test connection | Config → AI Assistant |
| Install count | Once a day, from the second day on: a random install id and the version (on Unraid, also the word Unraid) | Behavior → Privacy & sync → *Count this install*; `DISABLE_TELEMETRY=true`; `NEXTDASH_DISABLE_INSTALL_PING=1` for the count alone |
| Analytics | Only when switched on, with a random install code (**v1.22.3**) | See below |

**Offline mode.** `NEXTDASH_OFFLINE=1` closes, in one go, every request nextDash makes on its own to a host you never named: the GitHub release check, posts from nextdash.cc, the install count, analytics, the app icon sets from jsDelivr, the weather (the browser is not allowed to reach Open-Meteo either), tag suggestions from Wikidata, domain expiry lookups over RDAP and dating dead links in the Wayback Machine. What you set up yourself stays on: the checks, previews and icons of your bookmarks, network checks, your watched feeds, widgets, webhooks, alerts, push, the assistant provider, Raindrop, Brave search, image update checks once switched on, and lookups you start with a click (an archive lookup, a container's changelog, a video player). Config → Behavior → Privacy says *Offline mode: on (NEXTDASH_OFFLINE)* with the same two lists, and the switches it closes are greyed out.

<p align="center"><img src="screenshots/manual.md/23-what-nextdash-contacts.svg" alt="The nextDash install in the middle with nine lines going out. Solid lines are requests made when you use a feature: your bookmarks sites, your own services, weather and calendar providers, image registries and GitHub. Dashed lines run on a schedule: the GitHub release check, the nextdash.cc news feed and the daily install count. Dotted lines happen only when you ask or turn them on: analytics and your assistant provider" width="720"></p>
<p align="center"><sub>Everything nextDash contacts, grouped by what makes it call.</sub></p>

<a id="248-analytics"></a>

### 24.8 Analytics

nextDash can send anonymous usage statistics to a self-hosted [Umami](https://umami.is) instance at `stats.nextdash.cc`. It is off until you turn it on. The aim is to learn which features are used and what can be improved.

**Install count** is separate from the analytics below, and on by default. Once a day the server sends one request to `stats.nextdash.cc` with a random install id and the release you run, so the project can say how many installs exist. The first request goes out once the install has run for a day, and a restart does not send another one within the same day, so a server that only lives for minutes is never counted. On Unraid, which sets `HOST_OS=Unraid` in every container, it also says Unraid. Nothing else: no address, no settings, no bookmarks, no counts. The id lives in the file `install-id` in the data folder, and the time of the last request in `install-ping`; delete `install-id` for a new identity. The card that announces it waits two days after the analytics question. Turn it off under **Behavior → Privacy & sync → Count this install**, or for the whole server with `DISABLE_TELEMETRY=true`, which also stops the analytics below. `NEXTDASH_DISABLE_INSTALL_PING=1` (**v1.22.3**) stops the count alone and leaves the analytics as they are. It is for test runs and CI: every server started on an empty data folder is a new install to the count.

- **Turning it on or off**: the card on the dashboard (*Turn on*, *What is recorded?*, *No thanks*), **Config → Behavior → Privacy & sync → Privacy-friendly analytics**, or `:telemetry on` / `:telemetry off`. The page reloads, because the tracker script is only added to the page when analytics is on. Closing the card without answering asks again later; an answer is final.
- **For the whole server**: `DISABLE_TELEMETRY=true` (also `1`, `yes`, `on`) turns it off for everyone and greys out the switch. The same spellings work for `NEXTDASH_DISABLE_INSTALL_PING`, which switches off the install count only.
- **When off**: the tracker is not in the page and nothing is downloaded. The install count above is the only request that remains, until you switch that off too.

**What is recorded**: event names from a fixed list, with a few properties:

| Area | Recorded |
|---|---|
| Views and navigation | Opening views and config sections and tabs, switching pages by position |
| Panels | Opening search, commands, finders, the cheat sheet, the tag cloud, what's new and the bookmark form, and how the last two closed |
| Actions | Which command ran (by name), which menu entry was picked, bookmark opens and where from, edits, moves, deletes, checking changes, inbox, health and container actions |
| Outcomes | Whether adding or editing succeeded, or hit a duplicate, conflict or error |
| First-run help | Tours and tips shown and finished; how the Quick start guide opened and closed, which step was taken (by name), how many steps are done (as a band) and whether the language hint was used |
| Settings | The **name** of a setting you change, and on/off for toggles; which features are on, the language you set and the release you run (see *How often* below) |
| Size | Bucketed counts (for example `500+` bookmarks) |
| Widgets | How many widgets of each type, bucketed; a type you do not have is left out |
| Releases (**v1.22.3**) | When this browser moves to a newer release: the minor release it came from and went to (`v1.19` to `v1.21`), never on the first visit |
| First bookmark (**v1.22.3**) | Once per browser, on a new small install: how long after the first visit the first bookmark was added, as a band (10 minutes, a day, a week, later) |
| Errors (**v1.22.3**) | That something failed and in which view (`config`, `inbox`, `page`); never the message or the stack, at most three per page load, and only from nextDash's own scripts |
| Containers | How the Containers view is set up: which options are on, whether a socket and control are configured, and bucketed counts of hidden containers, custom addresses and waiting updates. Docker itself is not asked. Per action (start, stop, restart, update, mute and the like): which one, whether it worked, where it came from (row, side panel, menu, key, command, selection bar) and, for a selection, a bucketed count |
| Health, Inbox, Bookmarks view | Bucketed counts (checked, down, certificates due, unread) and the layout options chosen in their Config tabs |

**How often** (**v1.22.3**): the settings, size, widgets, containers and view snapshots are not sent on every page load. A snapshot goes out the first time, when it has changed, in a new calendar month, or when a week has passed since the last one; a new release always sends a full set. What this browser last sent is kept in its local storage under `nextdash.analytics`, and only while analytics is on. Settings that never differ between installs are no longer sent, and a widget type you do not have is left out rather than sent as zero.

**Install code** (**v1.22.3**): with the analytics on, the settings snapshot carries a random code so that visits from one install count as one. Without it, the same install would count again every month and in every browser. The code is also handed to the statistics tool as the identity of the visit, so the sessions of one install stay together for longer than the 30 days its own visitor id lasts. The code is made on the server from the `install-id` file and hashed, so it cannot be matched to the install count; delete the file for a new one. It is only sent while analytics is on, and not at all in the demo. There is no extra switch: it follows **Privacy-friendly analytics**.

**Where it runs** (**v1.22.3**): nextDash does not send the address you open it on. The hostname is replaced by one word, `localhost`, `lan` (a private address or a name without dots) or `domain`; the referrer and the page title are not sent. The snapshot also says how the server runs (`docker`, `unraid` or `other`) and which language is set. A page load is one pageview; moving between views is a view event, not a pageview.

Every count is rounded into a band. **Never recorded:** bookmark names, URLs, search text, page or category names, notes or tag names, container, image or widget names, or any address. No cookies, no profile, no cross-site tracking. This is separate from the open counts in [§6](#6-opening-and-editing-bookmarks), which never leave your server.

<a id="249-operations"></a>

### 24.9 Operations

- `GET /version`: version and commit.
- `GET /api/health`: the server answers. `GET /api/health?deep=1` also checks that the data folder takes a write and has 100 MB free, and answers `503` with a reason when not.
- `NEXTDASH_LISTEN_ADDR` makes the server listen on one address only, such as `127.0.0.1` or a Tailscale address; empty means all.
- Every error under `/api/` is JSON: `{"error": "…", "code": "…"}`.
- `GET /api/data-revision`: a hash of the bookmark data; open dashboard tabs poll it and refresh when something changes elsewhere.
- Preview data is kept in memory and written to disk every 30 seconds and on shutdown.
- `NEXTDASH_DATA_DIR` sets the data directory; `NEXTDASH_DISABLE_PREFETCH=1` skips the icon prefetch at start-up.
- `NEXTDASH_HEALTH_STARTUP_GRACE` (default `15m`, a Go duration; `0` turns it off) is how long after start-up a bookmark's first failed check is held back instead of recorded, so services that start together with nextDash are not marked broken; a second failure at least 45 seconds later is recorded as usual, and Retest all always records at once.
- For the public demo only: `NEXTDASH_DEMO=1` turns an instance into a seeded demo that puts its data back to the start every `NEXTDASH_DEMO_RESET_MINUTES` (default 30) and once nobody has written for `NEXTDASH_DEMO_IDLE_MINUTES` (default 10). It empties its data directory on every start and reset, so it needs `NEXTDASH_DATA_DIR` set to a directory of its own and refuses one that holds a real install. Its Docker is an imaginary one, so the Containers view works too, compose stacks included: five stacks with a compose file and a `.env` that you can read, edit, check and run (Down stops a stack's containers and keeps them, so the stack stays on the list), and a reset puts them all back. See `deploy/demo/docker-compose.yml`.
- Demo only: `NEXTDASH_DEMO_ANALYTICS_ID` is the Umami website id the demo counts its visits into (page views, events, heatmaps and screen replays), in a count separate from every install's. Unset, the demo counts nothing. The demo bar and Config → Privacy say so. A normal install ignores it, and `DISABLE_TELEMETRY` switches it off as well.
- For the test suite only: `NEXTDASH_ICON_SETS_FIXTURE` and `NEXTDASH_UNRAID_FIXTURE` name a directory the app icon sets and the Unraid API answer from instead of the network. A real install leaves them unset.
- For the test suite only: `NEXTDASH_SEED=minimal` starts a new data folder with the small one-page set instead of the twelve starter links, and `NEXTDASH_DISCOVERY_FIXTURE` names a JSON file that app discovery reads instead of the Docker socket. A real install leaves both unset.

<a id="2410-sharing-the-status-page-over-the-internet"></a>

### 24.10 Sharing the status page over the internet

The status page ([§12.7](#127-the-status-page)) is meant for people outside your home. nextDash has no login, so **never put the whole app on the internet for it**. Let your reverse proxy pass only two paths: `/s/` (the page and its data) and `/static/status/` (its own style and script). Everything else gets a 404 from the proxy.

With Caddy:

```
status.example.net {
    @status path /s/* /static/status/*
    reverse_proxy @status nextdash:8080
    respond 404
}
```

With nginx, inside the `server` block:

```nginx
proxy_set_header X-Forwarded-For $remote_addr;
location /s/             { proxy_pass http://nextdash:8080; }
location /static/status/ { proxy_pass http://nextdash:8080; }
location /               { return 404; }
```

`8080` is the container's own port in these examples; use the address and port of your install. The `proxy_set_header` line tells nextDash who the visitor is, and replaces whatever the visitor sent in that header themselves. Caddy does this on its own.

**Name the proxy.** Add the proxy's address to `NEXTDASH_TRUSTED_PROXIES` ([§24.3](#243-local-addresses-and-outgoing-requests)). Without it nextDash cannot tell who is behind the proxy:

- With **Only from the home network** on, every request that comes through the proxy is refused, whatever address it claims. The same happens with a named proxy that does not pass the visitor's address on.
- Every visitor counts as the proxy's one address for the rate limit of 60 requests a minute, shared by page loads and the once-a-minute refresh. With about 50 or more pages open at once, visitors start getting *not found*.

**The link.** Anyone who has the link can open the page, so sharing the link is sharing the page. When it went further than you meant, press **New link…** in Config → Status page; the old link stops at once. For a page only your household needs, turn on **Only from the home network**.

**Logs.** nextDash keeps the link's secret part out of its own log (it writes `/s/…`). Your proxy's access log may still record the full address: turn logging off for these paths, or keep that log private.

**What nextDash does for you.** The page asks search engines not to index it, sends no referrer to the services it links to, and answers a wrong, old or stopped link with the same plain *not found* as any unknown address. After restoring a backup the old link does not come back; Config → Status page makes a new one when you open it.

**Think about what it reveals.** The page shows which services you run and when you plan maintenance. Tick **Link** only for services whose address is meant to be public.

<sub>[↑ Contents](#table-of-contents)</sub>

---

<a id="2411-the-assistant"></a>

### 24.11 The assistant

The assistant answers questions about your bookmarks in plain words, for example *which of my Docker bookmarks are down?* or *tag everything about Proxmox*. It runs on a model you choose: Claude, OpenAI, or a server of your own such as Ollama. It is off until you turn it on, and it is off in the demo. Open it with `:ask` in the command palette, with or without a question after it: with one, it starts a new conversation and asks it straight away. `=` in the search bar does the same: `=` on its own lists your latest conversations (`Enter` opens one), and `=` followed by a question asks it as a new conversation. Like `:ask`, what follows the `=` is never stored in the search history or the recents.

<p align="center"><img src="screenshots/manual.md/23-assistant-conversations.jpg" alt="The search bar after typing a single equals sign: the latest three conversations listed, newest first" width="560"></p>
<p align="center"><sub>`=` on its own lists your latest conversations.</sub></p>

The panel is laid out like the command palette: you type your question in the line at the top (`Enter` sends, `Shift+Enter` starts a new line), your conversations are listed on the left and the open one is shown on the right. With the question line empty, `↑` and `↓` walk the list and `Enter` opens the conversation you are on; `Esc` closes the panel.

<p align="center"><img src="screenshots/manual.md/23-assistant-panel.jpg" alt="The assistant panel: a question about links that are down, the answer as a short list of three bookmarks, and two proposals underneath, a tag change and a deletion marked Destructive, each with Apply and Skip, with the conversations on the left" width="620"></p>
<p align="center"><sub>An answer with its proposals: nothing changes until you press Apply.</sub></p>

**How an answer is drawn.** The panel shows Markdown: headings (as bold lines), lists, numbered lists, `code` and code blocks, links to pages of nextDash and tables. A table that is wider than the panel scrolls sideways. The assistant is asked for a short layout: one sentence that answers, then the detail, a list item per thing, and a table only for three or fewer short columns.

**Setting it up.** Under **Config → AI Assistant** (a page of its own in the Services group, with one tab, **Settings**) four panels follow each other: **Turn it on**, **Provider**, **Conversations** and **What it can see and do**. Each opens with a line saying what it is for, and the controls that need more than a label have an **ℹ** button beside them that explains them: the switch, the provider, the key, the server address, the model, **Test connection**, the two limits, **Delete all conversations** and the last panel. Under **Test connection** a line says what is still missing (the assistant is off, no key is saved, no address or no model). The fields stay open while the assistant is off, so you can fill them in first. To set it up, tick **Turn the assistant on** and pick a **Provider**:

| Provider | What you fill in |
|---|---|
| Claude | An **API key**. **Model** is optional; left empty, nextDash uses its built-in default, shown as the field's placeholder |
| OpenAI | An **API key**. **Model** is optional in the same way |
| OpenAI-compatible (Ollama, LM Studio…) | The **Server address**, for example `http://ollama.lan:11434/v1`, and a **Model**. The key is optional; most home servers take none. Local and LAN addresses are allowed here |

**Save key** keeps the key on the server in `data/ai-secrets.json`, apart from your settings; it is never shown again, only *Key saved.*, and **Remove key** deletes it. A key per provider is kept, so switching back and forth does not lose one. **Test connection** sends a tiny test request to the provider and reports the model it used or what went wrong. Nothing else leaves nextDash until you ask something.

**What the provider receives.** Only when you ask a question or press **Test connection**; there are no background calls. A question carries:

- your question, and the earlier messages of that conversation (the last 20);
- today's date and the names of your pages;
- the answers of the lookups the assistant makes while it works on that question, for example the bookmarks a search found.

Nothing else is sent: not your whole collection, not your settings (unless *Settings overview: read* is on and it looks them up, and then only the safe subset in [§24.6](#246-the-mcp-endpoint)), and not your key to anyone but the provider.

**What it can read.** The same read tools as the MCP endpoint ([§24.6](#246-the-mcp-endpoint)), following the same group switches under **Data & backups → Webhooks → MCP access**. Searching and looking up bookmarks, tags and pages are always available; *Health and Inbox: read*, *Containers: read* and *Settings overview: read* add those lookups when ticked. With them on it can answer counts and rankings (*how many bookmarks are linked to a container*, *which bookmarks have the lowest health score*), health and usage statistics for one bookmark or the whole collection, which container belongs to which bookmark, check how one bookmark has fared day by day, read the Inbox and Trash figures, say which version is running and whether the status page is on, and describe how nextDash is configured; when a switch it needs is off, it says which one. The group checkboxes can be ticked when either the MCP endpoint or the assistant is on, and the assistant does not need the `/mcp` address to be switched on. Container logs still need the write token when one is set, and environment variables are never returned. The assistant does not run container actions itself, whatever *Containers: control* says. The last panel of the settings page shows the six switches as On or Off, read-only, with an **Open MCP access** button that takes you to them.

**What it knows about nextDash.** Ask it how something works, what nextDash can do or where a setting lives and it looks the answer up in the manual and the README that ship with your install; the lookup happens inside nextDash and sends nothing to the web, and the passages it finds travel with the question like the other lookups above. Its answers can contain links that open a page, such as *Config → Containers*, and they open without leaving the dashboard. Where the manual does not say, it tells you so rather than guessing.

**What it can change.** Nothing by itself. When it thinks something should change, it adds a **proposal** under its answer, one row per change: a bookmark to add, edit, move or delete, a category to create or rename, or a container action. Adding is always possible; editing, moving, deleting and the categories need *Bookmarks: edit and delete* to be ticked, container actions need *Containers: control*. Each row shows what would happen and why, with **Apply** and **Skip** at its right end. Nothing is touched until you press Apply, and the change is checked again at that moment: the group must still be ticked, and with `NEXTDASH_WRITE_TOKEN` set Apply needs the write token ([§24.2](#242-the-write-token)). **Apply all** applies the pending changes of an answer in one go, but it skips deletes and container actions: those you apply one at a time. A change that failed can be tried again or skipped; an applied or skipped one is final. Applied changes appear in the activity log with the source `assistant`, and a deleted bookmark goes to the Trash as usual.

**What is stored.** Conversations are kept in `data/ai-conversations.json`: the texts, which tools were used and how large their answers were, the proposals with what became of them, and the token counts. The full answers of the lookups are never stored. nextDash keeps the **Conversations to keep** most recent (50 by default) for **Days to keep them** (90 by default); older ones are removed when a new answer is saved, and both numbers can be changed. Delete one conversation with the × button next to it in the panel, or all of them with **Delete all** at the foot of the list (it asks once more first) or **Delete all conversations** in the Assistant section. With `NEXTDASH_WRITE_TOKEN` set, asking a question, **Test connection** and deleting conversations all need the write token ([§24.2](#242-the-write-token)), because asking spends your key; reading conversations and the assistant's status do not.

**Limits and cost.** One question runs at most 8 rounds of lookups, 20 lookups in all, and two minutes; if it hits the rounds or the lookups, you get the partial answer with a line saying where it stopped. The two minutes are different: if the time runs out the whole question is dropped, with the lookups and proposals so far, and you see *The provider took too long to answer.* A provider error saves nothing and puts your question back in the box. Every answer shows the provider, the model and the tokens it used, so you can see what a question costs on your account.

**Backups.** The conversation file travels in every backup. The key travels only with **Tokens and passwords** ([§20.1](#201-backups-data)); without it, a restore keeps the key in use.

<a id="25-troubleshooting"></a>

## 25. 🛠️ Troubleshooting

> [!NOTE]
> **In short:** find the symptom, read the cause and the fix. The list runs from an empty dashboard to widgets that show nothing.

<a id="the-dashboard-is-empty-after-install"></a>

### The dashboard is empty after install

The example bookmarks may have been removed. Add bookmarks with **&** or **+**, or import a browser file under Config → Data & backups.

<a id="host-not-allowed"></a>

### The dashboard says "Host not allowed"

A write token is set and the address you opened is a public name nextDash does not know. Add the name to `NEXTDASH_ALLOWED_HOSTS` ([§24.2](#242-the-write-token)) and restart, or open nextDash by its IP address or a private name instead.

<a id="the-dashboard-does-not-load"></a>

<a id="server-not-reachable"></a>

### "Server not reachable" at the top

A thin bar says *Server not reachable · last updated HH:MM* when the nextDash server has stopped answering: the container stopped, the machine went to sleep or the network between them is gone. One failed request is not enough for it, and neither is a tab waking up while the Wi-Fi reconnects: two checks a few seconds apart must fail first. The time is when the page last heard from the server, so what it shows is at least that old. The bar goes away by itself once the server answers again; nothing is lost that was saved before.

<a id="something-went-wrong"></a>

### "Something went wrong" at the bottom

A script of nextDash itself failed unexpectedly. **Reload** starts the page again, **Copy report** puts the same error report on the clipboard as Config → About → *Copy error report*, to paste into an issue. An error from a browser extension or another site's script never shows it, it appears at most once a minute and three times per page, and after three in ten minutes it stays away, so a page that breaks while it loads cannot get stuck in a loop.

### The dashboard does not load

A toast offers **Reload**. Check that the server runs and that `/api/pages`, `/api/settings` and `/api/bookmarks` answer. Broken device settings in the browser fall back to the server's settings.

<a id="a-change-in-another-tab-does-not-show"></a>

### A change in another tab does not show

Open dashboard tabs poll `GET /api/data-revision` and refresh when bookmarks change. If a sync fails, use **Retry** on the toast.

<a id="a-shortcut-does-not-open-its-bookmark"></a>

### A shortcut does not open its bookmark

- Another bookmark may use the same shortcut. The Bookmarks view's Health filters list shortcut conflicts.
- With the cursor on the grid, `g`, `j`, `k`, `t` and `x` keep their grid meaning; use search for those shortcuts.
- Check **Typing a bookmark shortcut** under Behavior → Keyboard & search. It may be set to wait for a pause or for Enter.
- Focus must not be in a text field.

<a id="bookmarks-seem-to-be-missing"></a>

### Bookmarks seem to be missing

Usually a filter: a tag view (`Escape` leaves it), `Shift + F`, a filter in the Bookmarks view's rail, or a limit on items per category. Deleted bookmarks are in the trash for 30 days.

<a id="a-data-file-is-damaged"></a>

### A data file is damaged

A full disk or a crash can leave a file in the data directory that nextDash cannot read. It does not save an empty version over that file.

- **Settings, colours and finders**: nextDash starts with the defaults and keeps the damaged file beside the new one, with `.broken` added to its name (`settings.json.broken`).
- **Other files**: either the damaged file is set aside in the same way and that part starts again, or saving to it fails until the file is repaired. The server log names every file that was set aside.
- To get your data back, restore a backup ([§20](#20-data-backups-and-import)), or repair the JSON and put the file back while nextDash is stopped.

<a id="an-import-says-0-new"></a>

### An import says "0 new"

Every address already exists on the chosen page, or the file has no http(s) links.

<a id="a-bookmark-with-a-private-address-is-refused"></a>

### A bookmark with a private address is refused

The address is `localhost`, `192.168.x.x` or another private host while **Allow localhost & private-network bookmarks** is off (Behavior → General).

<a id="a-self-hosted-service-shows-as-broken"></a>

### A self-hosted service shows as broken

It probably needs a sign-in, or answers 401. On the bookmark's Health tab in the Bookmarks view, choose **Expected response**: add `401` to the healthy status codes, or pick a stored sign-in ([§12.1](#121-availability-modes)).

<p align="center"><img src="screenshots/manual.md/24-broken-but-works.svg" alt="A decision tree. A bookmark shows broken although the site opens for you. Open its Health tab and read the cause. An HTTP 401 or sign-in page: add 401 to the healthy status codes or pick a stored sign-in in Expected response. TLS with a self-signed certificate: tick Accept a certificate this machine does not trust. Content: change the text the page must contain or clear both test fields. No answer from DNS, timeout or refused: switch on Allow localhost and private-network bookmarks for your own network, or raise the check timeout. Right after a start, or with no connection, failures are held back" width="720"></p>
<p align="center"><sub>When a bookmark shows broken but the site works.</sub></p>

<a id="the-colours-look-wrong-after-the-system-switched-to-dark"></a>

### The colours look wrong after the system switched to dark

Hard-refresh once (`Ctrl + Shift + R` / `Cmd + Shift + R`) to drop JavaScript from an older release.

<a id="a-new-release-does-not-seem-to-have-arrived"></a>

### A new release does not seem to have arrived

An open tab keeps the files it loaded. Reload once.

<a id="the-update-check-fails"></a>

### The update check fails

The **Version** panel on Config → Overview and the bar in the What's new window say why the check for a new release failed:

- **GitHub's hourly request limit for this address is used up**: without a token GitHub allows 60 requests an hour per public address, shared with everything else on your network. nextDash waits for the reset and asks again at the time it names. Set a token under **Config → Containers → Updates → GitHub** and the limit becomes 5000 an hour; the check uses it automatically.
- **nextDash paused its outgoing requests for a moment**: its own limit on outgoing requests; it asks again within a minute.
- **Could not reach GitHub**: the server cannot reach `api.github.com`. Check its DNS, proxy or firewall.
- **GitHub did not answer as expected**: followed by what GitHub said; try again later.

<a id="the-quick-start-bar-does-not-appear"></a>

### The Quick start bar does not appear

It slides in a moment after a fresh install's dashboard loads, on page 1 only and not on phones, and stays until every step is done or you close it for good. It is out of the way in Config and the other views, and while a modal is open. **Show quick start again** (Behavior → Privacy & sync → Onboarding) brings it back.

<a id="the-weather-does-not-show"></a>

### The weather does not show

Set a city, or choose *Automatic (by IP)*, under Appearance → Date & weather, and check that weather is switched on. The Weather widget says so when no location is set.

<a id="the-calendar-widget-shows-nothing"></a>

### The Calendar widget shows nothing

- Set **Calendar feed URL (.ics)** under Appearance → Date & weather. Use the private ICS address from your calendar app, not the calendar's web page. An address that starts with `webcal://` works too.
- The server fetches the feed, so it must be reachable from the machine nextDash runs on.
- The feed is cached for 15 minutes; changing the address redraws at once.

<a id="the-rss-widget-shows-nothing"></a>

### The RSS widget shows nothing

- Give the widget at least one feed address (RSS or Atom), one per line.
- A web page instead of a feed is reported as such.
- The server fetches the feeds; each is cached for 15 minutes.

<a id="a-system-widget-shows-no-figures"></a>

### A system widget shows no figures

The tile names the missing step, usually a mount or an environment variable ([§16.4](#164-system-widgets-and-what-they-need)).

<a id="browser-notifications-do-not-arrive"></a>

### Browser notifications do not arrive

They need HTTPS in Safari and on iPhone and iPad, and nextDash on the home screen on iPhone and iPad. Permission is per browser.

<a id="the-extension-cannot-save"></a>

### The extension cannot save

- Check the server address and that nextDash runs.
- **?** on the toolbar button: open the popup, then set the address, or press **Allow access**.
- **401**: set the write token in the extension's settings.
- **409**: the shortcut is already used on that page.
- Refused writes and rate limits are logged when the **Refused access** channel is on (Logs → Activity trail, or `NEXTDASH_ACTIVITY_LOG=security`).

<a id="the-containers-view-is-missing-or-read-only"></a>

### No apps are offered

- **No card at all**: the Docker socket is not mounted, **Suggest new apps** is off (Config → Containers → View), or the first card was already answered; a new container is then asked about, added or proposed in the inbox as **New apps** says.
- **An app is missing**: it has a bookmark already, it answers with neither a page nor a sign-in page from where the server reaches, it is under **Ignored apps**, or it carries `nextdash.hide=true`. A container behind a proxy nextDash cannot read the host from: give it `nextdash.url` ([§15.10](#1510-apps-it-finds-on-its-own)).
- **The address is wrong**: set **Docker host address** under Config → Containers → View → Links, or the `nextdash.url` label.

### The Containers view is missing or read-only

- **Missing entirely**: `NEXTDASH_DOCKER_SOCKET` is not set, or the socket is not mounted; the Containers widget will say so too.
- **Visible but nothing can be started, stopped, updated or removed**: `NEXTDASH_DOCKER_CONTROL=1` is not set, or there is no write token in a build that expects one.
- **Socket present but every action fails**: the socket may be owned by `root:root` (common on Docker Desktop); add `NEXTDASH_RUN_AS_ROOT=1`. `:ro` on the socket mount does not stop the daemon accepting writes on a writable socket. The protection is the control flag and the token, not the mount flag.

<sub>[↑ Contents](#table-of-contents)</sub>

### The Glances page is missing or shows nothing

See [§16A.12](#16a12-troubleshooting): the page needs a Glances 4 server, its address in Config → Glances and, on a private network, **Allow localhost & private-network bookmarks** switched on.

---

<a id="26-quick-reference"></a>

## 26. 📌 Quick reference

<a id="most-used-keys"></a>

### Most-used keys

| Keys | What they do |
|---|---|
| Just type | Search |
| <kbd>Enter</kbd> | Open the top result |
| <kbd>&gt;</kbd> · <kbd>:</kbd> · <kbd>!</kbd> · <kbd>#</kbd> | Search · commands · finders · tags |
| <kbd>@</kbd> | Search all pages |
| <kbd>+</kbd> · <kbd>&amp;</kbd> | Add · quick add |
| <kbd>Ctrl</kbd> + <kbd>V</kbd> | Paste a URL |
| <kbd>1</kbd>–<kbd>9</kbd> · <kbd>Shift</kbd> + <kbd>P</kbd> | Pages · pages panel |
| <kbd>&#42;</kbd> · <kbd>/</kbd> · <kbd>?</kbd> | Recent · tag cloud · keys and help |
| <kbd>←</kbd> <kbd>↑</kbd> <kbd>↓</kbd> <kbd>→</kbd> · <kbd>j</kbd> <kbd>k</kbd> | Move |
| <kbd>Esc</kbd> | Back, or home |
| <kbd>e</kbd> · <kbd>m</kbd> · <kbd>t</kbd> · <kbd>p</kbd> | Edit · move · tags · pin the bookmark under the cursor |
| <kbd>d</kbd> · <kbd>c</kbd> · <kbd>q</kbd> · <kbd>s</kbd> | Delete · checking · QR code · share |
| <kbd>Shift</kbd> + <kbd>E</kbd> | Edit mode |
| <kbd>Shift</kbd> + <kbd>H</kbd> · <kbd>Shift</kbd> + <kbd>S</kbd> | Key legend · mode strip |
| <kbd>Shift</kbd> + <kbd>N</kbd> · <kbd>Shift</kbd> + <kbd>W</kbd> | Notifications bell · news of watched feeds |
| <kbd>Shift</kbd> + <kbd>B</kbd> | Bookmarks view |
| <kbd>Shift</kbd> + <kbd>U</kbd> | Bookmarks view (Unsorted) |
| <kbd>Shift</kbd> + <kbd>T</kbd> | Tag view of every bookmark |
| <kbd>Shift</kbd> + <kbd>I</kbd> | Inbox |
| <kbd>Shift</kbd> + <kbd>C</kbd> | Containers |
| <kbd>Shift</kbd> + <kbd>G</kbd> | Glances |
| <kbd>,</kbd> | Config |
| <kbd>Shift</kbd> + <kbd>A</kbd> | Themes |

<a id="config"></a>

### Config

| Keys | What they do |
|---|---|
| <kbd>,</kbd> or <kbd>&lt;</kbd> | Open config |
| <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>Shift</kbd> + <kbd>K</kbd> | Find a setting |
| <kbd>j</kbd> / <kbd>k</kbd> | Previous / next section |
| <kbd>Alt</kbd> + <kbd>←</kbd> / <kbd>→</kbd> or <kbd>[</kbd> <kbd>]</kbd> | Previous / next tab |
| <kbd>Esc</kbd> | Close, then leave |

<a id="addresses"></a>

### Addresses

| Address | Opens |
|-----|------|
| `/` | The dashboard |
| `/#config`, `/#config/<section>/<tab>` | Config |
| `/#config/help/<tab>/<topic>` | A help topic |
| `/#bookmarks[/<page>]?q=&cat=&filter=&health=&tag=&sort=&rev=&group=` | The Bookmarks view |
| `/#unsorted` | The Bookmarks view, on Unsorted |
| `/#health` | Redirects into the Bookmarks view, on Broken |
| `/#inbox` | The inbox |
| `/#docker`, `/#docker/<name>`, `/#docker?filter=updates` | The Containers view |
| `/#search?q=…` | A search |
| `/#search?web=…` | A web search ([§8.3](#83-beyond-the-current-page)) |
| `/add?url=…` | Save to the inbox |
| `/opensearch.xml` | The browser search engine description |
| `/opensearch-web.xml` | The same for web search, while an engine is on |
| `/manifest.webmanifest` | The installed app |

<a id="data-location"></a>

### Data location

Docker: the mounted volume (for example `./data`, mounted at `/app/data`). Binary: `./data` next to it, or `NEXTDASH_DATA_DIR`.

<sub>[↑ Contents](#table-of-contents)</sub>

---

<a id="glossary"></a>

## 27. 🔤 Glossary

100 key terms, each in one line with a link to where the manual explains it.

[A](#glossary-a) · [B](#glossary-b) · [C](#glossary-c) · [D](#glossary-d) · [E](#glossary-e) · [F](#glossary-f) · [H](#glossary-h) · [I](#glossary-i) · [L](#glossary-l) · [M](#glossary-m) · [N](#glossary-n) · [P](#glossary-p) · [Q](#glossary-q) · [R](#glossary-r) · [S](#glossary-s) · [T](#glossary-t) · [U](#glossary-u) · [V](#glossary-v) · [W](#glossary-w)

<a id="glossary-a"></a>

**A**

| Term | Meaning | Explained in |
|---|---|---|
| Action buttons | The fixed buttons beside the grid: add, search, commands, finders and the rest, each with its key. | [§4](#the-action-buttons) |
| App discovery | nextDash noticing which containers are web apps and offering them as bookmarks, with their icon, a status check and a link to the container. | [§15.10](#1510-apps-it-finds-on-its-own) |
| Activity trail | A machine-readable record, one JSON line per event, kept apart from the readable log. | [§21.2](#212-activity-trail) |
| Alert | A message posted when a monitored bookmark goes down and again when it recovers, with how long it was down; when a host takes many bookmarks down at once, the alerts become one message. | [§12.4](#124-alerts) |
| Analytics | Anonymous usage statistics sent to a self-hosted Umami instance, off until you turn them on. | [§24.8](#248-analytics) |
| Automatic backups | A backup made on its own every day, week (default), two weeks or month; the newest three are kept, plus one per week for 4 weeks and one per month for 6 months. | [§20.1](#201-backups-data) |
| Availability mode | Off, Periodic or Monitor: how often, and by whom, a bookmark is checked. | [§12.1](#121-availability-modes) |

<a id="glossary-b"></a>

**B**

| Term | Meaning | Explained in |
|---|---|---|
| Backdrop | What is drawn behind the bookmarks; every theme has one of its own, and you can pick any of more than 280. | [§17.4](#174-type-and-background) |
| Backup | A ZIP of the whole data directory, downloaded or stored on the server, by hand or on a schedule. | [§20.1](#201-backups-data) |
| Bookmark | A saved link with a name, address, page and category, tags, an optional shortcut, a note and a pin. | [§3.3](#33-bookmarks) |
| Bookmarklet | A button for your browser's bookmarks bar that saves the page you are on to nextDash, from any browser. | [§22.2](#222-capture-without-the-extension) |
| Bookmarks view | The library: every bookmark on every page in one workbench, with a rail of filters, a list and a side panel. | [§11](#11-the-bookmarks-view) |
| Browser notifications | Push messages that reach a device even with nextDash closed; switched on per device with Enable on this device. | [§12.4](#browser-notifications) |

<a id="glossary-c"></a>

**C**

| Term | Meaning | Explained in |
|---|---|---|
| Category | A named section on a page, with its own sort order and, if you like, an icon and several columns. | [§9.2](#92-categories) |
| Certificate | A monitored site's certificate: warnings go out 30, 7 and 3 days before it expires, and the Certificates widget lists those expiring soon. | [§12.4](#124-alerts) |
| Character | One of twelve archetypes a theme names; it decides what kind of surface the theme draws, such as lacquer, glass or neon. | [§17.2](#172-character) |
| Cheat sheet | A searchable list of keys and commands, opened with `?` or `F1`. | [§7.6](#76-the-cheat-sheet) |
| Collection health | A modal with Overview, Monitors and Trend tabs for the whole library, opened with `h` in the Bookmarks view. | [§11.8](#118-collection-health) |
| Command (`:`) | A line typed after `:` in the command palette to change or open something. | [§8.5](#85-commands) |
| Config | A view inside the dashboard, in the same tab, where every setting lives in sections. | [§18](#18-config) |
| Container | A Docker container on the machine nextDash runs on, listed and managed in the Containers view. | [§15](#15-containers) |
| Containers view | The view for those containers, opened with `Shift + C` or `:docker`, with a Containers and a Disk tab. | [§15.1](#151-opening-it) |
| Corner card | A card in the corner that offers something once, such as a review round or browser notifications; one at a time, and each can be dismissed. | [§4](#corner-cards) |
| Custom theme | A theme of your own, made or recoloured in the theme editor and listed beside the packaged ones. | [§17.5](#175-custom-themes) |
| Custom widget | A widget that reads figures from any service that answers with JSON. | [§16.5](#165-the-custom-widget) |

<a id="glossary-d"></a>

**D**

| Term | Meaning | Explained in |
|---|---|---|
| Dashboard grid | The page of categories and widgets, as distinct from the Bookmarks view. | [§3.5](#35-views) |
| Data directory | Where nextDash keeps all its data: `./data` by default, `NEXTDASH_DATA_DIR` to put it elsewhere. | [§26](#data-location) |
| Density | Comfortable, Compact, Dense or Auto: how tight rows sit, for the dashboard, inbox and Containers view alike. | [§17.6](#176-grid-and-rows) |
| Disk tab | Shows what images, volumes and the build cache take up, with clean-ups that ask first. | [§15.7](#157-disk) |
| Docker control | `NEXTDASH_DOCKER_CONTROL=1`: lets nextDash start, stop, pause, restart, update and remove containers; off by default, so a mounted socket only reads. | [§15.5](#155-actions-and-updates) |
| Docker socket | How nextDash talks to Docker; without it the Containers view shows a setup card. | [§15.6](#156-what-it-needs) |
| Compose stack | The containers one compose project started; the Containers view opens its files, services and log in one panel. | [§15.12](#1512-compose-stacks) |
| Drift | A page that still answers but is no longer the page you saved: it redirects, has been retitled or was rewritten. | [§12.3](#123-drift) |

<a id="glossary-e"></a>

**E**

| Term | Meaning | Explained in |
|---|---|---|
| Environment variables | Settings the server reads from `NEXTDASH_…` variables before it starts, such as the data directory, the write token and Docker access; the full list is in the README. | [§24.1](#241-production-docker) |
| Expected response | What a monitored page must say or return to count as healthy: a phrase, or status codes. | [§12.2](#122-expected-response) |
| Extension | The nextDash Bookmark Saver for Chrome, Chromium and Firefox, which saves the current tab to a page or the inbox and finds your bookmarks from any tab. | [§22.1](#221-the-extension) |

<a id="glossary-f"></a>

**F**

| Term | Meaning | Explained in |
|---|---|---|
| Filter | A way to narrow what is shown: `tag:`, `category:`, `status:` and more in search, and the rail's groups in the Bookmarks view. | [§8.2](#82-filters) |
| Finder (`!`) | A shortcut that sends a query to another site, as in `! g nextdash`. | [§8.6](#86-finders) |
| Watch feeds | Follows the RSS or Atom feed of a site you choose and tells you when it publishes something. | [§14](#14-watch-feeds) |
| Glances | A server that reports one machine's processor, memory, disks, processes and containers. nextDash reads a Glances 4 host for its Glances page and widget. | [§16A](#16a-glances) |
| Glances page | The view for one Glances host, opened with `Shift + G` or `:glances`, with Overview, Processes, Containers, Disks, Network, Insights, History, Alerts and Hosts sections. | [§16A.1](#16a1-opening-it) |

<a id="glossary-h"></a>

**H**

| Term | Meaning | Explained in |
|---|---|---|
| Header | The top of the dashboard: clock, weather and view name on the left, the page switcher in the middle, the destinations on the right. | [§4](#the-header) |
| Hypr mode | A click opens the bookmark in a new browser tab and then closes the installed app's window. | [§6](#hypr-mode) |
| Incident (Glances) | A moment a reading stayed past its red line for a few readings in a row, drawn as a red band on the graphs. | [§16A.4](#16a4-the-record) |

<a id="glossary-i"></a>

**I**

| Term | Meaning | Explained in |
|---|---|---|
| Image update | A newer tag of a container's image, found by checks on request and on an interval; it can be skipped, held or applied automatically. | [§15.5](#155-actions-and-updates) |
| Import | Reads a browser's bookmark file, other bookmark tools' exports, a Homepage, Dashy or Homer configuration or a CSV, showing a preview first and skipping duplicates; export goes the other way, as HTML or CSV. | [§20.1](#import-and-export-bookmarks) |
| Inbox | Where links wait until you decide where they go; a list of its own, not a page. | [§13](#13-inbox) |
| Installed app | nextDash added to the home screen or installed from the browser, with the custom title and favicon; it also receives shared links. | [§23](#install-as-an-app) |

<a id="glossary-l"></a>

**L**

| Term | Meaning | Explained in |
|---|---|---|
| Page history | The earlier states nextDash keeps of a page: its links (bookmarks and categories) and its layout (widgets and block order), in one list you can restore from. | [§18.3](#page-history) |
| Link preview card | The card that opens when you hover a bookmark or press `v`: what the page is, what it says, your note and tags. | [§4](#the-link-preview-card) |
| Logs window | A window that follows a container's log as it is written, with search and filter. | [§15.8](#158-the-logs-window) |
| Look | A ready-made combination of backdrop, surface, headers and type that leaves the theme's colours alone. | [§17.1](#looks) |

<a id="glossary-m"></a>

**M**

| Term | Meaning | Explained in |
|---|---|---|
| Maintenance window | A recurring period when downtime is expected: failures in it send no alert and do not count against uptime. | [§12.5](#125-maintenance-windows) |
| MCP endpoint | An address at `/mcp` where MCP clients can search, add and (with switches) edit bookmarks, read Health, the Inbox and containers, act on containers, and run or manage network tests; off until you switch it on. | [§24.6](#246-the-mcp-endpoint) |
| Assistant | Ask about your bookmarks in plain words with Claude, OpenAI or a server of your own; it looks things up and proposes changes you apply one by one; off until you switch it on. | [§24.11](#2411-the-assistant) |
| Monitor | The availability mode where the server checks a bookmark on its own interval and keeps 30 days of history, uptime, outages and alerts. | [§12.1](#121-availability-modes) |
| Mute | Holds back the alerts for one bookmark, which is still checked and shows as down with a Muted badge; a container's notices can be muted too. | [§12.4](#muting-one-bookmark), [§15.9](#159-notices) |

<a id="glossary-n"></a>

**N**

| Term | Meaning | Explained in |
|---|---|---|
| Network check | A TCP, Ping, DNS, TLS, HTTP detail or JSON test of a bookmark's own host, run on a schedule with a history and alerts, or once with Run once. Up to six per bookmark; found in the side panel's Tests tab. | [§11.14](#1114-the-tests-tab-network-checks) |
| Note | Plain text on a bookmark; search matches it and the preview card shows it. | [§10.5](#105-notes) |
| Notice | A message sent when a container stops unexpectedly, keeps restarting or turns unhealthy, and again when it recovers. | [§15.9](#159-notices) |

<a id="glossary-p"></a>

**P**

| Term | Meaning | Explained in |
|---|---|---|
| Page | A separate set of categories and bookmarks, such as Work or Home. | [§9.1](#91-pages) |
| Page switcher | The control in the header that moves between pages; its look is a setting. | [§4](#the-page-switcher) |
| Page template | A page saved as a file, with its layout, categories, widgets and links, to import on another install. | [§9.8](#98-page-templates) |
| Path | The route to one value in a service's answer, such as `server.disk[0].used`; a Custom widget reads one figure per path. | [§16.5](#custom-widget-paths) |
| Pin | Keeps a bookmark at the top of its category, whatever the sort. | [§3.3](#33-bookmarks) |
| Preset | A Custom widget filled in for one service: its address, figures, sign-in type and refresh interval. 42 are included. | [§16.5](#custom-widget-presets) |
| Promote | Move an Unsorted bookmark onto a real page, with a page and category, through the bookmark form. | [§11.11](#1111-unsorted-and-promote) |

<a id="glossary-q"></a>

**Q**

| Term | Meaning | Explained in |
|---|---|---|
| QR code | A bookmark's address drawn as a code to scan with a phone, from `q` or the row menu; drawn in the browser, so the address goes nowhere. | [§6](#qr-code) |
| Quick add (`&`) | Press `&`, type a name, address and optional shortcut on one line, and press Enter. | [§5.1](#51-quick-add) |
| Quick start | The bar at the bottom of a new install's dashboard, and the guide it opens: what to do with the example links, the language, the weather and ten next steps. | [§2](#first-launch) |
| Quiet hours | A window in which alerts are held and then summed up in one message when it ends; the downtime still counts. | [§12.5](#quiet-hours) |

<a id="glossary-r"></a>

**R**

| Term | Meaning | Explained in |
|---|---|---|
| Rail | The column beside the Bookmarks view's list: a summary and filter groups for views, health, pages, categories and tags. | [§11.1](#111-the-rail) |
| Recent bookmarks (`*`) | A narrow panel with what you opened recently on this page. | [§6](#recent-bookmarks) |
| Reminders | Another message for a monitor or container that is still down, after 15 minutes up to 4 hours, up to a number of times you choose. | [§12.5](#reminders) |
| Rollback | Puts a container back on the image its last update replaced, while that image is still on the host. | [§15.5](#155-actions-and-updates) |
| Rot report | A list of what has gone, moved, failed for over a month or broke this week. | [§11.10](#1110-rot-report) |
| Row menu | The menu on a Bookmarks view row, from a right-click, `Shift + F10` or `m`: open, copy, share, edit, checking, health details and more. | [§11.5](#115-the-row-menu) |

<a id="glossary-s"></a>

**S**

| Term | Meaning | Explained in |
|---|---|---|
| Selecting several | Tick several bookmarks with `x` or `X` and act on them together: move, tag, pin, check, open, copy or delete. | [§7.5](#75-selecting-several) |
| Server logs | What the server has been doing (background jobs, imports, checks and requests), readable without shell access; recording is off until you switch it on. | [§21.1](#211-server-logs) |
| Shortcut | One or two letters on a bookmark that open it from the dashboard. | [§3.3](#33-bookmarks) |
| Side panel | Opens beside a focused row: Details, Health and Usage in the Bookmarks view; Overview, Resources, Logs and What's new in the Containers view. | [§11.3](#113-the-side-panel), [§15.3](#153-the-side-panel) |
| Smart collection | A group nextDash fills for you from how you use your bookmarks, such as Today, Most used or Stale; switched on under Structure. | [§9.6](#96-smart-collections) |
| Source | A service bookmarks keep arriving from, with its own token and an import that previews before it writes. | [§20.2](#202-sources) |
| Spread across columns | Lets one category run across several columns, from its header's right-click menu or `Shift + W`. | [§9.5](#95-spreading-a-category-across-columns) |
| Stale | A bookmark not opened within the stale threshold (*count as neglected after* in Config → Bookmarks). | [§9.6](#96-smart-collections) |
| Statistics | Config → Statistics: counts of what you have and what you use, worked out from the data on your server. | [§19](#19-statistics) |
| Surface | How a theme is drawn: depth, glow, effects and card glass, each starting on Follow the theme. | [§17.3](#173-surfaces) |

<a id="glossary-t"></a>

**T**

| Term | Meaning | Explained in |
|---|---|---|
| Tag | A free label on a bookmark, stored in lower case, with an optional colour. | [§10.1](#101-tags-on-a-bookmark) |
| Tag cloud and tag view | Every tag from every page in three sizes with counts; pick one to open its tag view: all its bookmarks from every page in a table, with related tags, bulk actions and rename, merge or remove for the tag. Shift to stack, type to find. | [§10.2](#102-filtering-by-tag) |
| Tag collection | A group nextDash makes of every tag that enough bookmarks use. | [§9.7](#97-custom-and-tag-collections) |
| Tag suggestions | Proposals for one tag for a whole group of bookmarks, from your own rules and other sources. | [§10.4](#104-tag-suggestions) |
| Theme | A colour scheme; 223 families each come in a light and a dark half, picked on the Theme tab or in the theme studio. | [§17.1](#171-themes) |
| Theme browser | The panel beside the dashboard, opened with `Shift + A`, for themes, backdrops, surfaces, headers, type and looks. | [§17.1](#the-theme-browser) |
| Theme editor | The page for recolouring a packaged theme or building a theme of your own, opened from the Theme tab; not the theme studio. | [§17.5](#175-custom-themes) |
| Timeline | A container's history in its side panel: crashes with exit code, out-of-memory kills, health changes, updates and rollbacks. | [§15.3](#153-the-side-panel) |
| Trash | Deleted bookmarks, pages and categories stay here for 30 days. | [§20.5](#205-trash) |
| Triage | Takes you through unread inbox links one at a time, in the same shape as Work through. | [§13.4](#134-triage) |

<a id="glossary-u"></a>

**U**

| Term | Meaning | Explained in |
|---|---|---|
| Unraid | The server nextDash can read through its API: seven read-only widgets and alerts, set up once in Config. | [Guide](#sh-unraid), [§16.6](#166-unraid-widgets) |
| Unsorted | A hidden page for bookmarks kept from the inbox with no page yet; they stay off the dashboard. | [§11.11](#1111-unsorted-and-promote) |
| Uptime | How much of the time a monitored bookmark answered, over 24 hours or 30 days; shown in the rail, Statistics, the Uptime widget and, if switched on, as a badge. | [§12.5](#uptime-badges) |
| Usage | Every open adds one to a bookmark's open count and records the time; it feeds Recently opened, Most used, Stale and statistics. | [§6](#usage) |

<a id="glossary-v"></a>

**V**

| Term | Meaning | Explained in |
|---|---|---|
| View | One of five parts of the page: the dashboard grid, Bookmarks view, inbox, Containers view and config. | [§3.5](#35-views) |

<a id="glossary-w"></a>

**W**

| Term | Meaning | Explained in |
|---|---|---|
| Web search | Optional search of the web from nextDash's search, off by default, through your own SearXNG or the Brave Search API; the engine sees your server, never your browser. | [§8.3](#searching-the-web) |
| Webhook | A receiver that another program is told about the moment something happens here. | [§20.3](#203-webhooks) |
| What's new | The release notes, opened once after an upgrade and later from the ★ button, `:whatsnew` or Help. | [§18.8](#whats-new) |
| Widget | A block beside the categories that shows something other than links. | [§16](#16-widgets) |
| Work through | Takes you through the bookmarks that need a decision, one pile at a time; `f` in the Bookmarks view. | [§11.7](#117-work-through-and-the-header-band) |
| Write token | A secret in `NEXTDASH_WRITE_TOKEN` that every write or destructive API call must then carry. | [§24.2](#242-the-write-token) |

<sub>[↑ Contents](#table-of-contents)</sub>

---

<a id="further-reading"></a>

## 📖 Further reading

| | Document | Contents |
|---|----------|----------|
| 🚀 | [README.md](README.md) | Install, security, environment variables, features |
| 📋 | [CHANGELOG.md](CHANGELOG.md) | Every release, new and fix |
| 🧩 | [integrations/README.md](integrations/README.md) | Scripts and launchers that save to nextDash |
| 🔌 | [extension/README.md](extension/README.md) | Developing the browser extension |
| 💬 | **Config → Help** | The same topics in the app, in six languages |
| ★ | **What's new** | The latest release notes, with earlier releases below |
