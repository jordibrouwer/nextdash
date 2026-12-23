/**
 * Device-specific settings: merge server settings with local device overrides.
 * Server-authoritative keys (favicon, font, collections) always win from the API.
 */
(function (global) {
    'use strict';

    const DEVICE_SETTINGS_KEY = 'dashboardSettings';
    const DEVICE_FLAG_KEY = 'deviceSpecificSettings';

    /**
     * Always loaded from server; never kept in device localStorage overlay.
     *
     * Beyond the look of the page, the server's own data: lists other browsers
     * add to, and what the server does on its own (alerts, backups, logs,
     * containers). Overlaid from an old device copy, a tag rule or saved search
     * added in another browser was gone here, and the next save from this
     * browser removed it from the server too.
     */
    const GLOBAL_SERVER_SETTING_KEYS = [
        'enableCustomFavicon',
        'customFaviconPath',
        'enableCustomFont',
        'customFontPath',
        'fontPreset',
        'collections',
        // Which bookmarks Quick launch holds or leaves out: content, not look.
        'quickLaunchAdded',
        'quickLaunchHidden',
        // Where a built-in or per-tag collection shows (desktop or phone): meant for every device.
        'collectionVisibleOn',
        'tagRules',
        'tagColors',
        'dismissedTagSuggestions',
        'savedSearches',
        'quickStart',
        'maintenanceWindows',
        'maintenanceTimeZone',
        // What the server does on its own, whichever browser set it: a phone
        // on device-only settings laid its old copy of these over the server.
        'analyticsOptIn',
        'updateCheckEnabled',
        'installPingEnabled',
        'mcpEnabled',
        'mcpBookmarksWrite',
        'mcpHealthInbox',
        'mcpContainersRead',
        'mcpContainersControl',
        'mcpSettingsOverview',
        'mcpNetTools',
        'aiEnabled',
        'aiProvider',
        'aiBaseURL',
        'aiModel',
        'aiHistoryMax',
        'aiHistoryDays',
        'allowLocalBookmarks',
        'backupExcludeSecrets',
        'healthAutoRecheckEnabled',
        'healthAutoRecheckIntervalHours',
        'inboxEnabled',
        'inboxDedupeUrls',
        'inboxDeleteAfterPromote',
        'detectSoftNotFound',
        'tagLookupOnline',
        'certWarnDays',
        'certWarnByHost',
        'domainExpiry',
        'domainWarnDays',
        'domainExpiryManual',
        'healthCheckTimeoutSeconds',
        'previewImageCacheMB',
        'trashRetentionDays',
        'trashMaxItems',
        'dockerStatsHistory',
        'discoverApps',
        'discoveryNewApps',
        'discoveryIgnored',
        'discoveryCardDone',
        'dockerHostSeen',
        'defaultMonitorIntervalMinutes',
        'newBookmarkCheckMode',
        'faviconRefreshPolicy',
        'calendarIcsUrl',
        'bookmarkArchiveUrl',
        'archiveSaveEnabled',
        'archiveSaveAccessKey',
        'archiveSaveSecret',
        'autoBackupEnabled',
        'autoBackupIntervalDays',
        'backupExcludeArchives',
        'serverLogEnabled',
        'serverLogLevel',
        'serverLogRetentionMode',
        'serverLogRetentionHours',
        'serverLogMaxEntries',
        'activityChannels',
        'activityOpenDetail',
        'monitorNotifyUrl',
        'monitorNotifyRetries',
        'monitorNotifyPreset',
        'monitorNotifyTelegramChatId',
        'monitorNotifyPushoverToken',
        'monitorNotifyPushoverUserKey',
        'monitorNotifyAppriseTag',
        'monitorNotifyDashboardUrl',
        'pushNotifyEnabled',
        'pushNotifySubject',
        'pushNotifyMonitor',
        'pushNotifyBackup',
        'pushNotifyContainers',
        'pushNotifyGlances',
        'pushNotifyNews',
        'pushNotifyReminders',
        'notifyNewsTarget',
        'feedWatchWindowMinutes',
        'feedWatchExpireHours',
        'feedWatchNewsView',
        'feedWatchOpenOnReturn',
        'feedStatsEnabled',
        'feedStatsKeepDays',
        'pushNotifyRelease',
        'dockerHiddenContainers',
        'dockerWebUIs',
        'dockerBookmarkLinks',
        'dockerUsageAlerts',
        'dockerCpuAlertPercent',
        'dockerMemAlertPercent',
        'dockerUsageAlertMinutes',
        'dockerAutoUpdate',
        'dockerAutoUpdateFrom',
        'dockerAutoUpdateTo',
        // Written by the drawer and Config like the docker keys above; missing
        // here, an old device copy turned web search off for everyone or put
        // old container icons back.
        'dockerContainerIcons',
        'dockerHostAddress',
        'dockerNotify',
        'dockerNotifyMuted',
        'dockerUpdateInterval',
        'dockerViewEnabled',
        'webSearchEngine',
        'webSearchSearxngUrl',
        // A pause set from the phone holds the server's notices for everyone.
        'notifyPausedUntil',
        // The server sends the notices, the digest and the reminders and runs
        // the network checks; kept on the device, these changed nothing.
        'quietHoursEnabled',
        'quietHours',
        'quietHoursAllow',
        'digestEnabled',
        'digestWeekday',
        'digestTime',
        'digestHealth',
        'digestUpdates',
        'digestUsage',
        'digestNews',
        'digestFeeds',
        'remindersEnabled',
        'remindAfterMinutes',
        'remindMax',
        'netToolsEnabled',
        'netToolsPing',
        'netToolsAllowCustomHost',
        'netToolsMaxChecks',
        // What the server answers to others, or counts and fetches itself.
        'captureToPage',
        'uptimeBadges',
        'bookmarkStaleDays',
        'showSiteNews',
        'unraidServers',
    ];

    /*
     * Not listed above on purpose: `mobileHome` (what a phone opens on) is a
     * device setting. With device-specific settings on, this browser's own value
     * wins over the server's, so a phone and a tablet may differ.
     */

    function isDeviceSpecificEnabled() {
        try {
            return localStorage.getItem(DEVICE_FLAG_KEY) === 'true';
        } catch {
            return false;
        }
    }

    function getDeviceSettingsRaw() {
        try {
            const stored = localStorage.getItem(DEVICE_SETTINGS_KEY);
            return stored ? JSON.parse(stored) : null;
        } catch {
            return null;
        }
    }

    function pickDeviceLocalSettings(settings) {
        const copy = { ...(settings || {}) };
        for (const key of GLOBAL_SERVER_SETTING_KEYS) {
            delete copy[key];
        }
        return copy;
    }

    function mergeServerAndDeviceSettings(serverSettings, deviceSettings) {
        const server = { ...(serverSettings || {}) };
        if (!isDeviceSpecificEnabled()) {
            return server;
        }
        const device = deviceSettings && typeof deviceSettings === 'object' ? deviceSettings : getDeviceSettingsRaw();
        if (!device) {
            return server;
        }
        const merged = { ...server, ...device };
        // Only a pair is looked for here: this tab's list of themes can be older
        // than a theme just made in another. One that is gone altogether is
        // settled as the page loads (theme-loader.js).
        merged.theme = global.ThemeUtils?.existingThemeId?.(merged.theme) || merged.theme;
        for (const key of GLOBAL_SERVER_SETTING_KEYS) {
            if (Object.prototype.hasOwnProperty.call(server, key)) {
                merged[key] = server[key];
            } else {
                // An empty list is left out of the answer; an old device copy
                // showed instead, and the next save sent it.
                delete merged[key];
            }
        }
        return merged;
    }

    /**
     * Persist the device-local subset. Returns whether it stuck.
     *
     * In device-specific mode this store is authoritative rather than a cache,
     * so callers that report "saved" to the user need to know when a quota or
     * private-mode error swallowed the write.
     */
    function saveDeviceLocalSettings(settings) {
        try {
            localStorage.setItem(DEVICE_SETTINGS_KEY, JSON.stringify(pickDeviceLocalSettings(settings)));
            return true;
        } catch {
            return false;
        }
    }

    /** Drop server-authoritative keys from device cache after a global server save. */
    function pruneDeviceCacheAfterServerSave() {
        if (!isDeviceSpecificEnabled()) {
            return;
        }
        const device = getDeviceSettingsRaw();
        if (!device) {
            return;
        }
        saveDeviceLocalSettings(device);
    }

    function clearDeviceLocalSettings() {
        try {
            localStorage.removeItem(DEVICE_SETTINGS_KEY);
        } catch {
            // ignore
        }
    }

    global.DeviceSettingsMerge = {
        GLOBAL_SERVER_SETTING_KEYS,
        isDeviceSpecificEnabled,
        getDeviceSettingsRaw,
        pickDeviceLocalSettings,
        mergeServerAndDeviceSettings,
        saveDeviceLocalSettings,
        pruneDeviceCacheAfterServerSave,
        clearDeviceLocalSettings
    };
})(typeof window !== 'undefined' ? window : this);
