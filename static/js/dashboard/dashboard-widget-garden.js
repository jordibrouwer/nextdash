/**
 * The garden widget: every monitored bookmark is a plant.
 *
 * It grows with the days without an outage, goes back one stage when there is
 * one, and droops while the service is down. The server works the growth out
 * from the history (internal/app/health_growth.go) and sends it with the facts
 * the badge fetches; nothing is asked for here.
 *
 * A bookmark keeps its kind of plant: it follows from the address.
 */
(function () {
    'use strict';

    const KINDS = ['tree', 'sunflower', 'cactus', 'fern', 'tulip'];
    const STAGES = [
        ['dashboard.widgetGardenSeedling', 'Seedling'],
        ['dashboard.widgetGardenYoung', 'Young'],
        ['dashboard.widgetGardenGrown', 'Fully grown'],
        ['dashboard.widgetGardenBloom', 'In bloom'],
    ];
    const STAGE_DAYS = [0, 7, 30, 90];
    const FULL_DAYS = STAGE_DAYS[3];
    const SOIL = { x: 45, y: 90 };

    /* ── The drawing: paper cut-outs in two shades ─────────────────────── */

    const GREEN = ['#6fae5c', '#4b8a47', '#5b9b50'];
    const DRY = ['#9a8b52', '#7d6f40', '#8a7b48'];
    const PETALS = {
        sun: ['#f3bd3c', '#d9942a'],
        tulip: ['#e8657a', '#c4465f'],
        star: ['#f07fb0', '#cf5a91'],
        dot: ['#f6c6d6', '#e79bb6'],
    };
    const DRY_PETALS = ['#b89a55', '#94783d'];
    const POT = '<ellipse cx="45" cy="90" rx="19" ry="3.4" fill="#5b3d2b"/>'
        + '<path d="M26 91h38l-4 21q-.6 3-4 3H34q-3.4 0-4-3Z" fill="#c9764c"/>'
        + '<path d="M50 91h14l-4 21q-.6 3-4 3h-7Z" fill="#a95d39" opacity=".6"/>'
        + '<rect x="23.5" y="88" width="43" height="7" rx="2.5" fill="#c9764c"/>';
    const FALLEN = '<ellipse cx="70" cy="115" rx="3.5" ry="1.5" fill="#b89a55"/>'
        + '<ellipse cx="19" cy="115.5" rx="3" ry="1.3" fill="#b89a55"/>';

    const n = (value) => value.toFixed(1);
    const rad = (deg) => (deg * Math.PI) / 180;
    const along = (a, b, c, t) => ({
        x: (1 - t) ** 2 * a.x + 2 * (1 - t) * t * b.x + t * t * c.x,
        y: (1 - t) ** 2 * a.y + 2 * (1 - t) * t * b.y + t * t * c.y,
    });

    /** One plant as SVG markup. Built from numbers only, never from a name. */
    function drawPlant(kind, stage, down) {
        const greens = down ? DRY : GREEN;
        const out = [];

        const curve = (a, b, c, width) => {
            out.push(`<path d="M${n(a.x)} ${n(a.y)}Q${n(b.x)} ${n(b.y)} ${n(c.x)} ${n(c.y)}" fill="none" stroke="${greens[2]}" stroke-width="${width}" stroke-linecap="round"/>`);
            return (t) => along(a, b, c, t);
        };
        // A stem stands; without water it bends over to one side.
        const stem = (height, lean, width, shift = 0) => {
            const x = SOIL.x + shift;
            const foot = { x, y: SOIL.y };
            return down
                ? curve(foot, { x, y: SOIL.y - height * 1.25 },
                    { x: x + (lean < 0 ? -1 : 1) * (height * 0.42 + 3), y: SOIL.y - height * 0.42 }, width)
                : curve(foot, { x: x + lean * 0.2, y: SOIL.y - height * 0.6 }, { x: x + lean, y: SOIL.y - height }, width);
        };
        const leaf = (at, angle, length, width, shade = 0) => {
            let turn = angle;
            if (down) {
                const left = angle > 90 || angle < -90;
                turn = at === SOIL ? (left ? -152 : -28) : (left ? 122 : 58) + (angle % 7);
            }
            const long = down ? length * 0.9 : length;
            const wide = (down ? width * 0.65 : width) * 0.72;
            const end = { x: at.x + Math.cos(rad(turn)) * long, y: at.y + Math.sin(rad(turn)) * long };
            const mid = { x: at.x + (end.x - at.x) * 0.42, y: at.y + (end.y - at.y) * 0.42 };
            const side = { x: -Math.sin(rad(turn)) * wide, y: Math.cos(rad(turn)) * wide };
            const half = `M${n(at.x)} ${n(at.y)}Q${n(mid.x + side.x)} ${n(mid.y + side.y)} ${n(end.x)} ${n(end.y)}`;
            out.push(`<path d="${half}Q${n(mid.x - side.x)} ${n(mid.y - side.y)} ${n(at.x)} ${n(at.y)}Z" fill="${greens[shade]}"/>`);
            if (long >= 12) out.push(`<path d="${half}Z" fill="#fff" opacity=".13"/>`);
        };
        const petals = (count, { x, y }, rx, ry, reach, fill) => {
            for (let i = 0; i < count; i += 1) {
                out.push(`<ellipse cx="${n(x)}" cy="${n(y - reach)}" rx="${n(rx)}" ry="${n(ry)}" fill="${fill(i)}" transform="rotate(${(i * 360) / count} ${n(x)} ${n(y)})"/>`);
            }
        };
        const dot = (x, y, r, fill) => out.push(`<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="${fill}"/>`);
        const colours = (name) => (down ? DRY_PETALS : PETALS[name]);

        const sunflower = (at, bud) => {
            const c = colours('sun');
            if (bud && !down) {
                dot(at.x, at.y, 7, greens[1]);
                dot(at.x, at.y - 1, 4.3, c[0]);
                return;
            }
            const r = bud ? 7 : (down ? 10 : 14);
            petals(12, at, r * 0.24, r * 0.5, r * 0.72, (i) => c[i % 2]);
            dot(at.x, at.y, r * 0.48, '#6b4226');
        };
        const tulip = ({ x, y }, r, bud) => {
            const c = colours('tulip');
            out.push(`<path d="M${n(x - r * 0.75)} ${n(y - r)}q${n(r * 0.4)} ${n(r * 0.5)} ${n(r * 0.75)} ${n(-r * 0.35)}q${n(r * 0.35)} ${n(r * 0.85)} ${n(r * 0.75)} ${n(r * 0.35)}q${n(r * 0.25)} ${n(r * 1.6)} ${n(-r * 0.75)} ${n(r * 1.6)}q${n(-r)} 0 ${n(-r * 0.75)} ${n(-r * 1.6)}Z" fill="${bud && !down ? c[1] : c[0]}"/>`);
            out.push(`<path d="M${n(x)} ${n(y - r * 1.3)}q${n(r * 0.5)} ${n(r)} 0 ${n(r * 1.85)}q${n(-r * 0.5)} ${n(-r * 0.9)} 0 ${n(-r * 1.85)}Z" fill="${c[1]}"/>`);
        };
        const blossom = (x, y, r) => {
            dot(x, y, r, colours('dot')[0]);
            dot(x, y, r * 0.35, '#f8dc7a');
        };

        const grow = {
            tree() {
                const height = [0, 26, 40, 46][stage];
                const half = [0, 4, 6, 8][stage] / 2;
                const { x, y } = SOIL;
                out.push(`<path d="M${x - half - 1} ${y}Q${x - half + 1} ${n(y - height * 0.6)} ${x - half - 3} ${y - height}H${x + half + 3}Q${x + half - 1} ${n(y - height * 0.6)} ${x + half + 1} ${y}Z" fill="#8c6242"/>`);
                [[], [[45, 60, 13]], [[34, 50, 13], [56, 50, 13], [45, 38, 15]],
                    [[28, 46, 14], [62, 46, 14], [45, 50, 14], [36, 31, 14], [55, 31, 14], [45, 20, 11]]][stage]
                    .forEach(([cx, cy, r], i) => {
                        const size = down ? r * 0.8 : r;
                        const top = down ? cy + 9 : cy;
                        dot(cx, top, size, greens[i % 2]);
                        out.push(`<circle cx="${n(cx - size * 0.25)}" cy="${n(top - size * 0.3)}" r="${n(size * 0.55)}" fill="#fff" opacity=".1"/>`);
                    });
                if (stage === 3 && !down) {
                    [[26, 42], [41, 27], [60, 40], [52, 17], [47, 48], [60, 29], [34, 51]].forEach(([bx, by]) => blossom(bx, by, 2.6));
                }
            },
            sunflower() {
                const at = stem([0, 34, 54, 64][stage], 3, 3);
                for (let i = 0; i < [0, 2, 4, 5][stage]; i += 1) {
                    leaf(at(0.2 + i * 0.15), i % 2 ? -155 : -25, [0, 13, 17, 18][stage], [0, 7, 9, 10][stage], i % 2);
                }
                if (stage >= 2) {
                    sunflower(at(1), stage === 2);
                } else {
                    leaf(at(1), -60, 12, 6);
                    leaf(at(1), -120, 12, 6, 1);
                }
            },
            cactus() {
                const height = [0, 24, 40, 50][stage] * (down ? 0.86 : 1);
                const full = [0, 24, 40, 50][stage];
                const half = [0, 16, 18, 20][stage] / 2;
                const lean = down ? 13 : 0;
                const { x, y } = SOIL;
                const top = y - height;
                out.push(`<path d="M${x - half} ${y}C${x - half} ${n(y - height / 2)} ${x - half + lean} ${n(top + half)} ${x - half + lean} ${n(top + half)}A${half} ${half} 0 0 1 ${x + half + lean} ${n(top + half)}C${x + half + lean} ${n(top + half)} ${x + half} ${n(y - height / 2)} ${x + half} ${y}Z" fill="${greens[1]}"/>`);
                [-0.5, 0, 0.5].forEach((k) => {
                    const rib = n(x + half * k);
                    out.push(`<path d="M${rib} ${y - 2}Q${rib} ${n(y - height * 0.6)} ${n(x + half * k + lean)} ${n(top + half * 0.7)}" stroke="${greens[0]}" stroke-width="1.6" fill="none" stroke-linecap="round"/>`);
                });
                const arm = (from, height2, way, up, push) => out.push(`<path d="M${n(from + push)} ${n(height2)}h${way * 7}q${way * 4} 0 ${way * 4} ${up > 0 ? -4 : 4}v${up > 0 ? 4 - up : -up - 4}" fill="none" stroke="${greens[1]}" stroke-width="8" stroke-linecap="round"/>`);
                if (stage > 1) {
                    arm(x + half - 2, y - full * 0.42, 1, down ? -9 : 13, lean * 0.4);
                    arm(x - half + 2, y - full * 0.28, -1, down ? -7 : 15, 0);
                }
                if (stage === 3 && !down) {
                    [[x, y - full - 1, 6], [x + half + 9, y - full * 0.42 - 14, 4]].forEach(([bx, by, r]) => {
                        petals(6, { x: bx, y: by }, r * 0.28, r * 0.55, r * 0.6, () => PETALS.star[0]);
                        dot(bx, by, r * 0.25, '#f8dc7a');
                    });
                }
            },
            fern() {
                const fronds = [0, 5, 7, 9][stage];
                const long = [0, 28, 42, 50][stage];
                const pairs = [0, 4, 6, 7][stage];
                const { x, y } = SOIL;
                for (let i = 0; i < fronds; i += 1) {
                    const f = (i / (fronds - 1)) * 2 - 1;
                    const a = { x: x + f * 3, y };
                    const b = down ? { x: x + f * 20, y: y - long * 0.7 } : { x: x + f * long * 0.28, y: y - long * (1 - 0.25 * Math.abs(f)) };
                    const c = down ? { x: x + f * 38, y: y + 2 } : { x: x + f * long * 0.78, y: y - long * (1.02 - 0.62 * f * f) };
                    curve(a, b, c, 1.6);
                    for (let j = 2; j <= pairs; j += 1) {
                        const t = j / pairs;
                        const p = along(a, b, c, t);
                        const q = along(a, b, c, Math.min(1, t + 0.05));
                        const r = along(a, b, c, t - 0.05);
                        const heading = (Math.atan2(q.y - r.y, q.x - r.x) * 180) / Math.PI;
                        const size = (1 - t * 0.62) * [0, 8, 10, 11][stage];
                        [-1, 1].forEach((z) => leaf(p, heading + z * 58, size, size * 0.42, z > 0 ? 1 : 0));
                    }
                }
                if (stage === 3 && !down) [[33, 52], [57, 48], [46, 38]].forEach(([bx, by]) => blossom(bx, by, 3.4));
            },
            tulip() {
                leaf(SOIL, -62, [0, 24, 34, 36][stage], 8);
                leaf(SOIL, -118, [0, 22, 31, 34][stage], 8, 1);
                if (stage < 2) return;
                const height = [0, 0, 54, 64][stage];
                tulip(stem(height * 0.92, 1, 2.6)(1), stage === 3 ? 10 : 7, stage === 2);
                if (stage === 3) tulip(stem(height * 0.66, -13, 2.2, -3)(1), 8, false);
            },
        };

        if (stage <= 0) {
            const at = stem(16, 0, 2.2);
            leaf(at(1), -32, 11, 6);
            leaf(at(1), -148, 11, 6, 1);
        } else {
            grow[kind]();
        }
        return `<svg viewBox="0 0 90 118" aria-hidden="true" focusable="false">${out.join('')}${POT}${down ? FALLEN : ''}</svg>`;
    }

    /* ── The widget ────────────────────────────────────────────────────── */

    const keyOf = (url) => window.BookmarkUrlUtils?.canonicalBookmarkURLKey?.(url) || String(url || '').toLowerCase();

    /** The kind of plant an address always gets. */
    function kindOf(url) {
        let hash = 2166136261;
        for (const letter of keyOf(url)) hash = Math.imul(hash ^ letter.codePointAt(0), 16777619) >>> 0;
        return KINDS[((hash ^ (hash >>> 15)) >>> 0) % KINDS.length];
    }

    /** "41 days", "12 min": a length of time in the reader's language. */
    function inUnits(dash, value, unit, display) {
        const lang = dash?.settings?.language || document.documentElement.lang || 'en';
        try {
            return new Intl.NumberFormat(lang, { style: 'unit', unit, unitDisplay: display }).format(value);
        } catch (_error) {
            return `${value} ${unit}`;
        }
    }

    function downFor(dash, since) {
        const minutes = Math.max(1, Math.floor((Date.now() - since) / 60000));
        if (minutes < 60) return inUnits(dash, minutes, 'minute', 'short');
        if (minutes < 48 * 60) return inUnits(dash, Math.floor(minutes / 60), 'hour', 'short');
        return inUnits(dash, Math.floor(minutes / 1440), 'day', 'long');
    }

    /** The plant of one address, or null when nothing monitors it. */
    function plantOf(url) {
        const entry = window.HealthFacts?.get?.(url);
        if (!entry?.monitor) return null;
        return {
            growth: entry.growth || { stage: 0, clean: 0, watched: 0, next: 0 },
            downSince: Number(entry.downSince) || 0,
        };
    }

    /** A plant in words: its stage, the line under it and what comes next. */
    function describe(dash, { growth, downSince }) {
        const say = (key, fallback) => window.DashboardWidgetUtils.label(dash, `dashboard.${key}`, fallback);
        const down = downSince > 0;
        const days = inUnits(dash, growth.clean, 'day', 'long');
        let caption = growth.clean >= FULL_DAYS ? inUnits(dash, FULL_DAYS, 'day', 'long').replace(/\p{Nd}+/u, (d) => `${d}+`) : days;
        if (growth.stage === 0 && growth.clean === growth.watched) {
            caption = growth.clean > 0
                ? say('widgetGardenNew', 'New, {days}').replace('{days}', days)
                : say('widgetGardenNewToday', 'New');
        }
        if (down) caption = say('widgetGardenDown', 'Down, {time}').replace('{time}', downFor(dash, downSince));
        const stage = say(STAGES[growth.stage][0].replace('dashboard.', ''), STAGES[growth.stage][1]);
        const next = growth.next > 0
            ? say('widgetGardenNext', '{days} to the next stage').replace('{days}', inUnits(dash, growth.next, 'day', 'long'))
            : '';
        const hint = down
            ? say('widgetGardenDownHint', 'Down now. The plant recovers when the service answers again.')
            : [stage, next].filter(Boolean).join(' · ');
        return { down, stage, next, caption, hint };
    }

    /** "41 days without an outage · 49 days to the next stage", or what being down means. */
    function summary(dash, plant) {
        const { down, caption, next, hint } = describe(dash, plant);
        if (down) return hint;
        const clean = plant.growth.clean > 0
            ? window.DashboardWidgetUtils.label(dash, 'config.bmGardenClean', '{days} without an outage').replace('{days}', caption)
            : caption;
        return [clean, next].filter(Boolean).join(' · ');
    }

    /* ── What the plants mean: one window, opened from three places ────── */

    const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    /** The round i. With an address, the window starts with that bookmark's own plant. */
    function infoButton(dash, { url = '', name = '' } = {}) {
        const label = esc(window.DashboardWidgetUtils.label(dash, 'dashboard.widgetGardenInfo', 'What the plants mean'));
        return `<button type="button" class="garden-info-btn" data-garden-info="${esc(url)}" data-garden-name="${esc(name)}"
            aria-haspopup="dialog" aria-label="${label}" title="${label}">i</button>`;
    }

    function infoHtml(dash, url, name) {
        const say = (key, fallback) => esc(window.DashboardWidgetUtils.label(dash, key.includes('.') ? key : `dashboard.${key}`, fallback));
        const bold = (text) => text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
        const plant = url ? plantOf(url) : null;
        const kind = plant ? kindOf(url) : 'sunflower';
        const now = plant ? describe(dash, plant) : null;

        let mine = '';
        if (plant) {
            const { growth } = plant;
            // Further along than its days without an outage: it was set back, not started over.
            const kept = !now.down && growth.next > 0 && STAGE_DAYS[growth.stage + 1] - growth.next > growth.clean;
            const title = now.down ? say('config.bmGardenDrooping', 'Drooping') : esc(now.stage);
            mine = `<div class="garden-info-mine">${drawPlant(kind, growth.stage, now.down)}<div>
                <strong>${esc(name)}: ${title}</strong>
                <p>${esc(summary(dash, plant))}${kept ? `<br>${say('widgetGardenInfoKept', 'It kept part of its growth after the last outage.')}` : ''}</p>
            </div></div>`;
        }

        const step = (stage, label, detail, down) => {
            const current = plant && (down ? now.down : !now.down && plant.growth.stage === stage);
            return `<li${down ? ' class="is-down"' : ''}${current ? ' aria-current="true"' : ''}>${drawPlant(kind, stage, down)}<strong>${label}</strong><span>${detail}</span></li>`;
        };
        const steps = STAGES.map(([key, fallback], stage) => step(stage, say(key, fallback),
            stage ? esc(inUnits(dash, STAGE_DAYS[stage], 'day', 'long')) : say('widgetGardenInfoStart', 'at the start'), false));
        steps.push(step(2, say('config.bmGardenDrooping', 'Drooping'), say('widgetGardenInfoDown', 'down right now'), true));

        return `<div class="garden-info">
            <p>${say('widgetGardenInfoIntro', 'Every bookmark on Monitor is a plant. The longer it runs without an outage, the bigger it gets.')}</p>
            ${mine}
            <ol class="garden-info-steps">${steps.join('')}</ol>
            <ul class="garden-info-rules">
                <li>${bold(say('widgetGardenInfoOutage', '**After an outage** a plant goes back one stage, not to the start. So it can be bigger than its days suggest.'))}</li>
                <li>${bold(say('widgetGardenInfoBlip', '**One failed check** is not an outage, unless it was the only check that day.'))}</li>
                <li>${bold(say('widgetGardenInfoKind', '**The kind of plant** means nothing: every address gets one of its own and keeps it.'))}</li>
            </ul>
        </div>`;
    }

    function openInfo(dash, { url = '', name = '' } = {}) {
        if (!window.AppModal?.alert) return;
        const say = (key, fallback) => window.DashboardWidgetUtils.label(dash, key, fallback);
        void window.AppModal.alert({
            title: say('dashboard.widgetGardenInfoTitle', 'What your plants tell you'),
            htmlMessage: infoHtml(dash, url, name),
            confirmText: say('config.gotIt', 'Got it'),
            modalMaxWidth: '640px',
        });
    }

    /*
     * Answered before anything under it: in a widget the button stands in a
     * header that folds on a click, on Enter and on a long press.
     */
    const infoOf = (event) => event.target.closest?.('[data-garden-info]');
    document.addEventListener('click', (event) => {
        const button = infoOf(event);
        if (!button) return;
        event.preventDefault();
        event.stopPropagation();
        openInfo(window.dashboardInstance, { url: button.dataset.gardenInfo, name: button.dataset.gardenName });
    }, true);
    ['pointerdown', 'mousedown', 'touchstart', 'dblclick'].forEach((type) => {
        document.addEventListener(type, (event) => { if (infoOf(event)) event.stopPropagation(); }, { capture: true, passive: true });
    });
    document.addEventListener('keydown', (event) => {
        if ((event.key === 'Enter' || event.key === ' ') && infoOf(event)) event.stopPropagation();
    }, true);

    /** The monitored bookmarks, one per address, in the order of the pages. */
    function plantsOf(dash) {
        const facts = window.HealthFacts;
        if (!facts?.get || !facts.updatedAt) return null;
        const found = new Map();
        (dash.allBookmarks || dash.bookmarks || []).forEach((bookmark) => {
            const plant = plantOf(bookmark?.url);
            if (!plant) return;
            const key = keyOf(bookmark.url);
            const tags = (Array.isArray(bookmark.tags) ? bookmark.tags : []).map((tag) => String(tag).trim().toLowerCase());
            if (found.has(key)) {
                found.get(key).tags.push(...tags);
                return;
            }
            found.set(key, {
                url: bookmark.url,
                name: String(bookmark.name || '').trim() || window.DashboardWidgetUtils.host(bookmark.url),
                tags,
                ...plant,
            });
        });
        return [...found.values()];
    }

    function render(body, widget, dash) {
        const utils = window.DashboardWidgetUtils;
        const say = (key, fallback) => utils.label(dash, `dashboard.${key}`, fallback);
        const wrap = utils.panel(body);
        // In a stack the tile has no header of its own to hold it.
        if (body.closest('.dashboard-stack-panel')) wrap.insertAdjacentHTML('afterbegin', infoButton(dash));
        const all = plantsOf(dash);
        if (!all) {
            utils.say(wrap, 'dashboard-widget-waiting', say('widgetUptimeWaiting', 'Checking…'));
            return;
        }
        const wanted = (Array.isArray(widget?.config?.tags) ? widget.config.tags : [])
            .map((tag) => String(tag).trim().toLowerCase()).filter(Boolean);
        const plants = wanted.length ? all.filter((p) => p.tags.some((tag) => wanted.includes(tag))) : all;
        if (!plants.length) {
            // On a new install this is the first thing the tile says.
            utils.say(wrap, 'dashboard-widget-empty', all.length
                ? say('widgetGardenNoTag', 'No monitored bookmark has one of these tags.')
                : say('widgetGardenNone', 'Nothing planted yet. Set a bookmark to Monitor and it grows here with every day without an outage.'));
            return;
        }

        // A plant keeps its place in the garden. Only when they do not all fit
        // do the ones that are down go first in who gets a place.
        const limit = utils.rowLimit(widget, 8);
        const chosen = new Set([...plants].sort((a, b) => Number(b.downSince > 0) - Number(a.downSince > 0)).slice(0, limit));

        const garden = document.createElement('div');
        garden.className = 'dashboard-garden';
        plants.filter((plant) => chosen.has(plant)).forEach((plant) => {
            const { growth } = plant;
            const { down, caption, hint } = describe(dash, plant);

            const button = document.createElement('button');
            button.type = 'button';
            button.className = `dashboard-widget-row dashboard-garden-plant${down ? ' dashboard-widget-row--bad' : ''}`;
            button.dataset.plant = kindOf(plant.url);
            button.dataset.stage = String(growth.stage);
            button.innerHTML = drawPlant(button.dataset.plant, growth.stage, down);
            const name = document.createElement('span');
            name.className = 'dashboard-garden-name';
            name.textContent = plant.name;
            const detail = document.createElement('span');
            detail.className = 'dashboard-garden-days';
            detail.textContent = caption;
            button.append(name, detail);

            button.title = `${plant.name}\n${hint}`;
            button.setAttribute('aria-label', `${plant.name}: ${caption}. ${hint}`);
            utils.bindRowAction(button, dash, {
                labelKey: 'widgetActionOpenHealth',
                labelFallback: 'Open in Bookmarks',
                href: plant.url,
                run: () => { utils.openHealthFor(dash, 'monitored', plant.name, false); },
            });
            garden.appendChild(button);
        });
        wrap.appendChild(garden);
        utils.appendOverflowRow(wrap, dash, plants.length - chosen.size, () => { utils.openHealthFiltered(dash, 'monitored'); });
    }

    window.DashboardWidgets = window.DashboardWidgets || {};
    window.DashboardWidgets.garden = render;
    // Stands in the tile's header (createWidgetElement).
    render.headerButton = infoButton;
    window.DashboardWidgetGarden = { KINDS, STAGES, kindOf, plantOf, describe, summary, infoButton, drawPlant };
})();
