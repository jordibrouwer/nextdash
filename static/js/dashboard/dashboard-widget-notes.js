/**
 * The notes widget: a few lines of text, some of them tickable.
 *
 * A homelab page has things to do that are not links -- close a port, swap a
 * disk -- and they ended up in another program beside the dashboard that is
 * already open. One text, stored in the widget itself, written in a small
 * Markdown: a line that starts with `[ ]` or `[x]` is a checkbox, and headings,
 * lists, quotes, code and tables draw as such. Ticking rewrites that one line,
 * so what is saved is still plain text you can read in the editor. The text is
 * worked out through NotesEngine -- on the server, or in the browser when
 * Config says so -- and this file only draws what comes back.
 */
(function () {
    'use strict';

    const U = () => window.DashboardWidgetUtils;
    const MAX = 6000;

    function label(dash, key, fallback) {
        return U().label(dash, key, fallback);
    }

    /** The text as the widget has it now: saving replaces the widget object. */
    function currentText(dash, widget) {
        const live = (dash.widgets || []).find((w) => String(w?.id) === String(widget?.id)) || widget;
        const text = live?.config?.text;
        return typeof text === 'string' ? text : '';
    }

    /** True when stored; never rejects, so an editor can keep the text. */
    async function save(dash, widget, text) {
        const trimmed = String(text || '').replace(/\s+$/, '');
        try {
            return (await dash.renderCore?.saveWidgetPatch?.(widget.id, {
                config: { text: trimmed === '' ? undefined : trimmed },
            })) === true;
        } catch (_error) {
            dash.showErrorNotification?.(label(dash, 'dashboard.widgetSaveFailed', 'Could not save the widget.'));
            return false;
        }
    }

    function draw(body, widget, dash) {
        const u = U();
        const panel = u.panel(body);
        const text = currentText(dash, widget);
        const lines = text === '' ? [] : text.split('\n');

        const edit = document.createElement('button');
        edit.type = 'button';
        edit.className = 'dashboard-widget-note-edit';
        edit.textContent = label(dash, 'dashboard.widgetNotesEdit', 'Edit');
        edit.addEventListener('click', () => startEdit(body, widget, dash));

        const actions = document.createElement('div');
        actions.className = 'dashboard-widget-note-actions';
        const expand = document.createElement('button');
        expand.type = 'button';
        expand.className = 'dashboard-widget-note-expand';
        expand.textContent = label(dash, 'dashboard.widgetNotesExpand', 'Open large');
        expand.addEventListener('click', () => openModal(body, widget, dash));
        actions.append(edit, expand);

        if (!lines.length) {
            const empty = u.say(panel, 'dashboard-widget-empty',
                label(dash, 'dashboard.widgetNotesEmpty', 'Nothing written yet. Start a line with [ ] for a checkbox.'));
            empty.after(actions);
            return;
        }

        const list = document.createElement('div');
        list.className = 'dashboard-widget-note-lines';
        panel.appendChild(list);
        // Only shown two columns wide: the count and the progress are more of
        // the reading, which a single column has no room for.
        const stat = document.createElement('span');
        stat.className = 'dashboard-widget-note-stats dashboard-widget-wide-only';
        actions.appendChild(stat);
        panel.appendChild(actions);

        let counts = null;
        /** "120 / 4,000 · 2 of 5 tasks", with `done` boxes ticked. */
        const paintStat = (done) => {
            if (!counts) return;
            const parts = [`${counts.chars.toLocaleString()} / ${MAX.toLocaleString()}`];
            if (counts.tasksTotal) {
                parts.push(label(dash, 'dashboard.widgetNotesTasks', '{done} of {total} tasks')
                    .replace('{done}', String(done)).replace('{total}', String(counts.tasksTotal)));
            }
            stat.textContent = parts.join(' · ');
        };

        const onTask = async (block, input, row) => {
            const fresh = currentText(dash, widget).split('\n');
            // The line as it was drawn: the text may have changed since
            // (another tab), and by position alone the wrong line was
            // ticked, or one past the end threw and nothing was saved.
            const at = fresh[block.index] === block.raw ? block.index : fresh.indexOf(block.raw);
            if (at < 0) {
                draw(body, widget, dash);
                return;
            }
            const mark = input.checked ? 'x' : ' ';
            fresh[at] = fresh[at].replace(/\[( |x|X)\]/, `[${mark}]`);
            row.classList.toggle('dashboard-widget-note-done', input.checked);
            const saving = save(dash, widget, fresh.join('\n'));
            // The block now describes the line as saved, before the server has
            // answered: the text on this screen has changed already. With the
            // old raw a second click on the same box found no line, redrew, and
            // the box jumped back with the click lost.
            block.raw = currentText(dash, widget).split('\n')[at] ?? fresh[at];
            block.index = at;
            block.checked = input.checked;
            paintStat(list.querySelectorAll('.dashboard-widget-note-task input:checked').length);
            if (!await saving) draw(body, widget, dash);
        };

        window.NotesEngine.render(dash, text).then(({ blocks, stats }) => {
            if (!list.isConnected) return;
            list.replaceChildren(window.NotesMarkdown.render(blocks, { onTask }));
            counts = stats;
            paintStat(stats.tasksDone);
        }).catch(() => {
            // The server could not be asked. Say so and show the words as they
            // are, rather than quietly working them out here: the setting
            // says where notes are processed, and that is not here.
            if (!list.isConnected) return;
            list.replaceChildren(...lines.map((line) => {
                const p = document.createElement('p');
                p.className = 'dashboard-widget-note-text';
                p.textContent = line;
                if (line.trim() === '') p.classList.add('dashboard-widget-note-gap');
                return p;
            }));
            const hint = document.createElement('p');
            hint.className = 'dashboard-widget-note-hint';
            hint.textContent = label(dash, 'dashboard.widgetNotesOfflinePlain', 'Could not reach the server. Showing plain text.');
            list.appendChild(hint);
        });
    }

    function openModal(body, widget, dash) {
        window.NotesModal?.open?.({
            dash,
            widget,
            text: currentText(dash, widget),
            max: MAX,
            save: (text) => save(dash, widget, text),
            onClose: () => draw(body, widget, dash),
        });
    }

    function startEdit(body, widget, dash) {
        const u = U();
        const panel = u.panel(body);
        const area = document.createElement('textarea');
        area.className = 'dashboard-widget-note-area';
        area.value = currentText(dash, widget);
        area.rows = Math.min(Math.max(area.value.split('\n').length + 1, 4), 14);
        area.maxLength = MAX;
        area.setAttribute('aria-label', label(dash, 'dashboard.widgetNotesEditLabel', 'Note text'));
        panel.appendChild(area);

        const hint = document.createElement('p');
        hint.className = 'dashboard-widget-note-hint';
        hint.textContent = label(dash, 'dashboard.widgetNotesHint', 'Ctrl+Enter saves, Escape cancels.');
        panel.appendChild(hint);

        // Registered before the keys below, in the capture phase: while its
        // menu is open, Escape and Enter are the menu's, not the editor's.
        const slash = window.NotesSlash?.attach(area, {
            dash,
            max: MAX,
            t: (key, fallback) => label(dash, key, fallback),
            onLimit: () => { hint.textContent = label(dash, 'dashboard.widgetNotesFull', 'Note full'); },
            onError: () => { hint.textContent = label(dash, 'dashboard.widgetNotesOfflinePlain', 'Could not reach the server. Showing plain text.'); },
        });

        let done = false;
        const finish = async (keep) => {
            if (done) return;
            done = true;
            if (keep && area.value !== currentText(dash, widget) && !await save(dash, widget, area.value)) {
                // Not stored: the editor stays, or the text is gone.
                done = false;
                // The grid was drawn again meanwhile: its tile shows the unsaved text.
                if (!body.isConnected) dash.renderCore?.refreshWidgets?.('notes');
                return;
            }
            slash?.destroy();
            draw(body, widget, dash);
        };
        area.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                void finish(false);
            } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                void finish(true);
            }
        });
        area.addEventListener('blur', () => { void finish(true); });
        area.focus();
        area.setSelectionRange(area.value.length, area.value.length);
    }

    function render(body, widget, dash) {
        body.replaceChildren();
        draw(body, widget, dash);
    }

    window.DashboardWidgets = window.DashboardWidgets || {};
    window.DashboardWidgets.notes = render;
})();
