/**
 * Config → Help: the tips & tricks section.
 *
 * Renders grouped tips into the #help-tips block. The block is a normal
 * .help-block, so the help filter, the quick-links nav and the accordion pick
 * it up for free — typing "tag" in the help filter finds these tips too.
 *
 * Tips are markup (they contain <code> keys), so they are inserted as HTML from
 * our own locale files and never from user input.
 */
(function () {
    'use strict';

    const TIP_GROUPS = [
        {
            titleKey: 'tipsGroupEveryday',
            titleFallback: 'Everyday',
            tips: [
                // What the dashboard does with a keystroke, before which key
                // does what: this is the question every other tip assumes an
                // answer to.
                'tipEverydayTyping',
                'tipEverydayGridLetters',
                'tipEverydayModes',
                'tipEverydayPages',
                'tipEverydayArrows',
                'tipEverydayEsc',
                'tipEverydayEscHome',
                'tipEverydayHomeBar',
                'tipEverydayOverview',
                'tipEverydayViews',
                'tipEverydayDensity',
                'tipEverydayGridFilter',
                'tipEverydayScrollBack',
                'tipEverydayCheatsheet',
                'tipEverydayLegend',
                'tipEverydayUsageHeat',
                'tipEverydayModifierOnly',
                'tipEverydayStrip',
                'tipWatchNews',
                'tipWatchFeedKey',
                'tipWatchPreviewPager',
                'tipWatchExpiry',
                'tipWatchFirstPosts',
                'tipPhoneTabs',
                'tipPhoneLongPress',
                'tipEverydayBell',
                'tipEverydayQuickLaunch',
            ],
        },
        {
            titleKey: 'tipsGroupAdding',
            titleFallback: 'Adding bookmarks',
            tips: [
                'tipAddPaste',
                'tipAddDrag',
                'tipReminder',
                'tipRelatedLinks',
                'tipAddImportDestination',
                'tipAddQuickAdd',
                'tipAddAnywhere',
                'tipAddCapture',
                'tipAddCaptureFields',
                'tipAddDuplicate',
                'tipAddFullModal',
                'tipAddShortcut',
            ],
        },
        {
            titleKey: 'tipsGroupEditing',
            titleFallback: 'Editing and organising',
            tips: [
                'tipEditInline',
                'tipEditQuickActions',
                'tipEditUndo',
                'tipEditDrag',
                'tipEditLockLayout',
                'tipEditMoveCategory',
                'tipEditMoveBlockKeys',
                'tipEditSelectionActions',
                'tipEditKeep',
                'tipEditPinForAWhile',
                'tipEditFeature',
                'tipEditTriage',
                'tipEditWorkbench',
                'tipEditTagSuggestions',
                'tipEditRenamePage',
                'tipEditPageTabDot',
                'tipEditCopyUrl',
                'tipEditQrCode',
                'tipEditCategorySpread',
                'tipEditPromote',
                'tipEditPanel',
                'tipEditShowOn',
                'tipListResizeColumns',
                'tipEditGroup',
                'tipEditStructure',
            ],
        },
        {
            titleKey: 'tipsGroupFinding',
            titleFallback: 'Finding things',
            tips: [
                'tipFindFilters',
                'tipFindHashTags',
                'tipFindSums',
                'tipFindTools',
                'tipFindShortcutMode',
                'tipFindGridShortcut',
                'tipFindAllPages',
                'tipFindFinders',
                'tipFindRandom',
                'tipFindTagCloud',
                'tipFindTagView',
                'tipFindTagColour',
                'tipFindRecent',
                'tipFindAddressBar',
                'tipFindExtension',
                'tipFindWeb',
            ],
        },
        {
            titleKey: 'tipsGroupMaintenance',
            titleFallback: 'Keeping it healthy',
            tips: [
                'tipMaintHealth',
                'tipMaintIgnoreError',
                'tipMaintBulkCheck',
                'tipMaintMonitorsPlace',
                'tipMaintReview',
                'tipMaintRotReport',
                'tipMaintMerge',
                'tipMaintSelectAll',
                'tipMaintMonitorStats',
                'tipMaintStatsUptime',
                'tipMaintCert',
                'tipMaintExpectText',
                'tipMaintMaintenanceWindow',
                'tipMaintTrash',
                'tipMaintEmergency',
                'tipMaintHistory',
                'tipMaintBackup',
                'tipMaintSignIn',
                'tipMaintArchive',
                'tipMaintNote',
                'tipMaintWorkThrough',
                'tipMaintCollectionHealth',
                'tipMaintBulkMute',
                'tipMaintNetChecks',
                'tipMaintNetRunOnce',
                'tipMaintNetPing',
                'tipMaintNetTrend',
                'tipMaintDependsOn',
            ],
        },
        {
            // The Docker host beside the bookmarks: a container, the bookmark
            // of its web UI, the check on that bookmark and the alerts both
            // send are one subject, so their tips sit together.
            titleKey: 'tipsGroupSelfHosted',
            titleFallback: 'Your self-hosted setup',
            tips: [
                'tipDataContainers',
                'tipHostMonitorWebUI',
                'tipDataContainerBookmark',
                'tipHostDiscovery',
                'tipHostDiscoveryLabels',
                'tipHostRunsIn',
                'tipDataContainerWebUI',
                'tipHostOnePlace',
                'tipDataContainerAutoUpdate',
                'tipHostHold',
                'tipHostLogs',
                'tipDataContainerColumns',
                'tipDataContainerBinds',
                'tipGlancesPage',
                'tipGlancesKeys',
                'tipGlancesBand',
                'tipGlancesTrack',
                'tipGlancesHosts',
                'tipGlancesContainers',
                'tipGlancesCommands',
                'tipGlancesCompare',
                'tipGlancesWidget',
                'tipTuneContainerList',
                'tipHostHomelabPage',
                'tipHostOtherHosts',
                'tipComposeStacks',
            ],
        },
        {
            titleKey: 'tipsGroupAssistant',
            titleFallback: 'The assistant',
            tips: [
                'tipAssistantAsk',
                'tipAssistantApply',
                'tipAssistantOwn',
                'tipAssistantMcp',
            ],
        },
        {
            titleKey: 'tipsGroupTuning',
            titleFallback: 'Making it yours',
            tips: [
                'tipTuneInfo',
                'tipTuneTheme',
                'tipTuneThemeBrowser',
                'tipTuneThemeGroups',
                'tipTuneThemeBrowserWidth',
                'tipTuneGloss',
                'tipTuneLooks',
                'tipTuneBackdrop',
                'tipTuneCardGlass',
                'tipTuneCategoryHeader',
                'tipTuneActionBar',
                'tipTuneActionKeyHint',
                'tipTuneGreeting',
                'tipTuneRestScreen',
                'tipTuneAnimations',
                'tipTuneSwitcher',
                'tipTunePreview',
                'tipTuneVideoCard',
                'tipTuneSmartCollections',
                'tipTuneReviewOffers',
                'tipTuneWidgets',
                'tipTuneWidgetFold',
                'tipTuneWidgetTabs',
                'tipTuneWidgetSchedule',
                'tipTuneWidgetMenu',
                'tipWidgetEverywhere',
                'tipTuneCustomWidget',
                'tipTuneAmbientWidgets',
                'tipTuneClockFace',
                'tipTuneHomeAssistant',
                'tipTuneRssWidget',
                'tipTuneDnsWidgets',
                'tipTuneCommands',
                'tipTuneCommandsMore',
                'tipTuneInboxConfig',
            ],
        },
        {
            titleKey: 'tipsGroupConfig',
            titleFallback: 'Config',
            tips: ['tipConfigKeyboard', 'tipConfigRowLetters', 'tipConfigFindValue', 'tipConfigWhatChanged', 'tipConfigLayoutHistory', 'tipConfigHub', 'tipConfigTours'],
        },
        {
            // Where bookmarks come from, where what happens here goes, and
            // what the server says about it.
            titleKey: 'tipsGroupData',
            titleFallback: 'Data in and out',
            tips: ['tipDataSources', 'tipDataPortable', 'tipDataImportDashboard', 'tipDataWebhooks', 'tipDataBeyondBookmarks', 'tipDataForgotten', 'tipDataLogs'],
        },
    ];

    function t(language, key, fallback) {
        const lang = language || window.configManager?.language;
        if (!lang?.t) return fallback ?? '';
        const full = `config.${key}`;
        const value = lang.t(full);
        return value && value !== full ? value : (fallback ?? '');
    }

    function render(language) {
        const host = document.getElementById('help-tips-body');
        if (!host) return false;

        const frag = document.createDocumentFragment();
        let count = 0;

        TIP_GROUPS.forEach((group) => {
            const items = group.tips
                .map((key) => t(language, key, ''))
                .filter(Boolean);
            if (!items.length) return;

            const title = document.createElement('h4');
            title.className = 'help-tips-group-title';
            title.textContent = t(language, group.titleKey, group.titleFallback);
            frag.appendChild(title);

            const list = document.createElement('ul');
            list.className = 'help-tips-list';
            items.forEach((html) => {
                const li = document.createElement('li');
                li.innerHTML = html;
                list.appendChild(li);
                count += 1;
            });
            frag.appendChild(list);
        });

        host.innerHTML = '';
        host.appendChild(frag);
        return count > 0;
    }

    window.ConfigHelpTips = { render, TIP_GROUPS };
}());
