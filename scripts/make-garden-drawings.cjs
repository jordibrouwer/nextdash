#!/usr/bin/env node
'use strict';

/*
 * The plants of MANUAL.md §16.7, drawn by the app's own code
 * (static/js/dashboard/dashboard-widget-garden.js), so the manual shows what
 * the dashboard shows. Run again after a change to the drawing:
 *
 *   node scripts/make-garden-drawings.cjs
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const out = path.join(root, 'screenshots', 'manual.md');
const source = fs.readFileSync(path.join(root, 'static/js/dashboard/dashboard-widget-garden.js'), 'utf8');
const window = {};
vm.runInNewContext(source, { window, document: { addEventListener() {} } });
const { KINDS, drawPlant } = window.DashboardWidgetGarden;

const inner = (kind, stage, down) => drawPlant(kind, stage, down).replace(/^<svg[^>]*>|<\/svg>$/g, '');
const write = (name, width, title, body) => fs.writeFileSync(path.join(out, name),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 118" width="${width}" height="118" role="img"><title>${title}</title>${body}</svg>\n`);

[['seedling', 'A seedling', 0], ['young', 'A young plant', 1], ['grown', 'A fully grown plant', 2], ['bloom', 'A plant in bloom', 3]]
    .forEach(([file, title, stage]) => write(`16-garden-${file}.svg`, 90, title, inner('sunflower', stage, false)));
write('16-garden-drooping.svg', 90, 'A drooping plant', inner('sunflower', 2, true));

const STEP = 110;
write('16-garden-kinds.svg', STEP * KINDS.length - 20, `The five kinds in bloom: ${KINDS.join(', ')}`,
    KINDS.map((kind, i) => `<g transform="translate(${i * STEP} 0)">${inner(kind, 3, false)}</g>`).join(''));
console.log(`${KINDS.length + 1} drawings in ${path.relative(root, out)}`);
