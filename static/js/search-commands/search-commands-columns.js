/**
 * Search Command: :columns
 * Changes the number of columns in the dashboard
 */

class SearchCommandColumns {
    constructor(language = null) {
        this.language = language;
        this.columnMap = ['1', '2', '3', '4', '5', '6', '7', '8'];
        this.columnDisplayNames = {
            '1': this.language ? this.language.t('dashboard.oneColumn') : '1 Column',
            '2': this.language ? this.language.t('dashboard.twoColumns') : '2 Columns',
            '3': this.language ? this.language.t('dashboard.threeColumns') : '3 Columns',
            '4': this.language ? this.language.t('dashboard.fourColumns') : '4 Columns',
            '5': this.language ? this.language.t('dashboard.fiveColumns') : '5 Columns',
            '6': this.language ? this.language.t('dashboard.sixColumns') : '6 Columns',
            '7': this.language ? this.language.t('dashboard.sevenColumns') : '7 Columns',
            '8': this.language ? this.language.t('dashboard.eightColumns') : '8 Columns'
        };
    }

    setLanguage(language) {
        this.language = language;
        // Update display names when language changes
        this.columnDisplayNames = {
            '1': this.language ? this.language.t('dashboard.oneColumn') : '1 Column',
            '2': this.language ? this.language.t('dashboard.twoColumns') : '2 Columns',
            '3': this.language ? this.language.t('dashboard.threeColumns') : '3 Columns',
            '4': this.language ? this.language.t('dashboard.fourColumns') : '4 Columns',
            '5': this.language ? this.language.t('dashboard.fiveColumns') : '5 Columns',
            '6': this.language ? this.language.t('dashboard.sixColumns') : '6 Columns',
            '7': this.language ? this.language.t('dashboard.sevenColumns') : '7 Columns',
            '8': this.language ? this.language.t('dashboard.eightColumns') : '8 Columns'
        };
    }

    getCurrentColumns() {
        const dash = window.dashboardInstance;
        if (dash?.settings?.columnsPerRow) {
            return String(dash.settings.columnsPerRow);
        }
        const grid = document.getElementById('dashboard-layout');
        const match = grid?.className?.match(/columns-(\d)/);
        return match ? match[1] : '3';
    }

    _buildColumnRow(column) {
        const displayName = this.columnDisplayNames[column] || `${column} Columns`;
        const current = this.getCurrentColumns();
        const name = column === current ? `${displayName} ✓` : displayName;
        return {
            name,
            shortcut: ':columns',
            stateId: `columns:${column}`,
            action: () => {
                this.applyColumns(column);
                if (window.dashboardInstance?.settings) {
                    window.dashboardInstance.settings.columnsPerRow = parseInt(column, 10);
                }
                return { stateId: `columns:${column}` };
            },
            type: 'command'
        };
    }

    handle(args) {
        // If args has one empty string, treat as no args
        const effectiveArgs = (args.length === 1 && args[0] === '') ? [] : args;

        if (effectiveArgs.length === 0) {
            return this.columnMap.map((column) => this._buildColumnRow(column));
        }

        const columnQuery = effectiveArgs.join(' ').toLowerCase();
        const matchingColumns = this.columnMap.filter((column) => {
            const displayName = this.columnDisplayNames[column] || `${column} Columns`;
            return displayName.toLowerCase().startsWith(columnQuery) || column.startsWith(columnQuery);
        });

        return matchingColumns.map((column) => this._buildColumnRow(column));
    }

    /**
     * Apply a column count
     * @param {string} columns - The number of columns to apply
     */
    async applyColumns(columns) {
        // Remove all column classes
        document.body.classList.remove('columns-1', 'columns-2', 'columns-3', 'columns-4', 'columns-5', 'columns-6', 'columns-7', 'columns-8');

        // Add the new column class
        document.body.classList.add(`columns-${columns}`);

        // Update the dashboard grid through the guarded path. Assigning
        // grid.className here directly was a replace: it stripped the inbox /
        // health / config layout class when the command ran over one of those
        // views, and dropped density-*, layout-* and the packed/masonry classes
        // in the grid itself. syncDashboardGridLayout() rebuilds the class list
        // from settings and no-ops outside the bookmarks view.
        const dash = window.dashboardInstance;
        if (dash?.settings) {
            dash.settings.columnsPerRow = parseInt(columns, 10);
        }
        if (typeof dash?.syncDashboardGridLayout === 'function') {
            dash.syncDashboardGridLayout();
        } else {
            const grid = document.getElementById('dashboard-layout');
            if (grid) {
                grid.className = `dashboard-grid columns-${columns}`;
            }
        }

        // Update settings
        const deviceSpecific = localStorage.getItem('deviceSpecificSettings') === 'true';

        if (deviceSpecific) {
            const settings = localStorage.getItem('dashboardSettings');
            if (settings) {
                try {
                    const parsed = JSON.parse(settings);
                    // Update columnsPerRow in localStorage
                    parsed.columnsPerRow = parseInt(columns, 10);
                    if (window.DeviceSettingsMerge?.saveDeviceLocalSettings) {
                        window.DeviceSettingsMerge.saveDeviceLocalSettings(parsed);
                    } else {
                        localStorage.setItem('dashboardSettings', JSON.stringify(parsed));
                    }
                } catch (e) {
                    console.error('Error parsing dashboard settings:', e);
                }
            }
        } else {
            // Through saveSettings, so this tab knows what the server now holds;
            // written around it, changing the value back in Config jumped back.
            const app = window.dashboardInstance;
            if (app?.settings && typeof app.saveSettings === 'function') {
                app.settings.columnsPerRow = parseInt(columns, 10);
                await app.saveSettings({ keys: ['columnsPerRow'] });
            } else {
                try {
                    const response = await (typeof nextDashFetch === 'function' ? nextDashFetch : fetch)('/api/settings');
                    if (response.ok) {
                        const currentSettings = await response.json();
                        currentSettings.columnsPerRow = parseInt(columns, 10);

                        // Save updated settings to server
                        await (typeof nextDashFetch === 'function' ? nextDashFetch : fetch)('/api/settings', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(currentSettings)
                        });
                    }
                } catch (error) {
                    console.error('Error saving columns to server:', error);
                }
            }
        }
    }
}

// Export for use in other modules
window.SearchCommandColumns = SearchCommandColumns;
