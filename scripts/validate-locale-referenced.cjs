#!/usr/bin/env node
'use strict';

/**
 * Every key the code asks for with a fallback has to exist in English.
 *
 * A call such as t('dashboard.glancesInsDay', 'A typical day') works without
 * the key: the fallback is shown. It is also shown in Dutch, German, French,
 * Spanish and Chinese, because the key that would carry their words was never
 * made. locale-parity cannot see it (the key is in none of the files), and
 * locale-unused looks the other way round. This is the third direction: from
 * the code to en.json.
 *
 * Three shapes are read:
 *  - a quoted "section.name" followed by a quoted fallback, anywhere (calls,
 *    `label: [key, text]` arrays);
 *  - a call through a helper that adds the section itself, such as
 *    formatDashboardLabel('name', {}, 'Text'), tq('name', 'Text') or a local
 *    `const t = (key, fb) => this.t(`config.${key}`, fb)`. What a helper adds
 *    is read from its own body, following helpers that call helpers;
 *  - the bare config keys of `info: [titleKey, messageKey]`.
 * A key built at run time (`dashboard.x_${id}`) is left alone.
 *
 * Two things are not keys: the few stems listed in STEMS below, and anything
 * inside a comment, where an example may use a made-up key.
 *
 * Needs `npm ci` (it parses with ESLint).
 */

const fs = require('fs');
const path = require('path');
const { Linter } = require('eslint');

const ROOT = path.join(__dirname, '..');
const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales', 'en.json'), 'utf8'));
const sections = Object.keys(en).filter((s) => en[s] && typeof en[s] === 'object');
const dotted = new RegExp(`^(?:${sections.join('|')})\\.[A-Za-z0-9_.]*[A-Za-z0-9_]$`);
const pair = new RegExp(
    `['"\`]((?:${sections.join('|')})\\.[A-Za-z0-9_]+)['"\`]\\s*,\\s*(?:'(?:[^'\\\\]|\\\\.)*'|"(?:[^"\\\\]|\\\\.)*"|\`(?:[^\`\\\\]|\\\\.)*\`)`,
    'g'
);
// Not keys by themselves: the look settings pass these and the code adds
// `Flat`, `Soft`... to them.
const STEMS = new Set(['config.themeDepth', 'config.themeEffects', 'config.categorySurface', 'config.glowStrength']);
// A callee of these names that cannot be followed to a definition (a helper
// handed in as an option) is still taken for a translator.
const TRANSLATOR_NAMES = new Set(['t', 'tr', 'tq', 'tf', 'tm', 'cfg']);

/** Whether en.json holds the key: flat in its section, or nested further down. */
function has(key) {
    if (STEMS.has(key)) return true;
    const parts = key.split('.');
    let node = en;
    for (let i = 0; i < parts.length; i += 1) {
        if (!node || typeof node !== 'object') return false;
        if (parts.slice(i).join('.') in node) return true;
        node = node[parts[i]];
    }
    return false;
}

function walk(dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full, out);
        else if (entry.name.endsWith('.js')) out.push(full);
    }
    return out;
}

const missing = new Map();
function report(key, where) {
    const list = missing.get(key) || [];
    list.push(where);
    missing.set(key, list);
}

// ---- parse every file, remembering what each plain call refers to ----

const calls = []; // { node, file }
const infos = []; // { node, file }
const definitionOf = new Map(); // call node -> function node of a local helper
const methods = new Map(); // method name -> [{ fn, file }]
const fileOf = new Map(); // function node -> file

const isFunction = (n) => n && /^(FunctionExpression|ArrowFunctionExpression|FunctionDeclaration)$/.test(n.type);

function collector(file) {
    return {
        create(context) {
            const addMethod = (name, fn) => {
                if (!methods.has(name)) methods.set(name, []);
                methods.get(name).push({ fn, file });
                fileOf.set(fn, file);
            };
            return {
                'MethodDefinition, Property'(node) {
                    if (node.key?.name && isFunction(node.value)) addMethod(node.key.name, node.value);
                    if (node.type === 'Property' && node.key?.name === 'info' && node.value.type === 'ArrayExpression') {
                        infos.push({ node, file });
                    }
                },
                CallExpression(node) {
                    calls.push({ node, file });
                    if (node.callee.type !== 'Identifier') return;
                    let scope = context.sourceCode.getScope(node);
                    while (scope) {
                        const variable = scope.set.get(node.callee.name);
                        if (variable) {
                            const def = variable.defs[0];
                            const fn = def?.type === 'FunctionName' ? def.node
                                : def?.type === 'Variable' && isFunction(def.node.init) ? def.node.init : null;
                            if (fn) {
                                definitionOf.set(node, fn);
                                fileOf.set(fn, file);
                            }
                            return;
                        }
                        scope = scope.upper;
                    }
                },
            };
        },
    };
}

const linter = new Linter();
for (const full of walk(path.join(ROOT, 'static', 'js'))) {
    const file = path.relative(ROOT, full);
    const source = fs.readFileSync(full, 'utf8');

    const stripped = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    let m;
    pair.lastIndex = 0;
    while ((m = pair.exec(stripped))) if (!has(m[1])) report(m[1], file);

    const isModule = /^(?:import|export)\s/m.test(source);
    const messages = linter.verify(source, [{
        plugins: { locale: { rules: { collect: collector(file) } } },
        rules: { 'locale/collect': 'error' },
        languageOptions: { ecmaVersion: 'latest', sourceType: isModule ? 'module' : 'script' },
        linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'off' },
    }]);
    const fatal = messages.find((x) => x.fatal);
    if (fatal) {
        console.error(`  ✗ ${file}:${fatal.line} could not be parsed: ${fatal.message}`);
        process.exit(1);
    }
}

// ---- what a helper puts in front of the key it is given ----

function children(node) {
    const out = [];
    for (const [k, v] of Object.entries(node)) {
        if (k === 'parent') continue;
        for (const item of Array.isArray(v) ? v : [v]) if (item && typeof item.type === 'string') out.push(item);
    }
    return out;
}

const calleeName = (node) => (node.callee.type === 'Identifier' ? node.callee.name
    : node.callee.type === 'MemberExpression' && !node.callee.computed ? node.callee.property.name : null);

/** Whether the call is the language object's own t(), which takes full keys. */
function isLanguageT(node) {
    const callee = node.callee;
    if (callee.type !== 'MemberExpression' || callee.property.name !== 't') return false;
    const object = callee.object;
    return /^(lang|language)$/.test(object.name || object.property?.name || '');
}

/** The functions a call may land in. */
function targets(node, file) {
    const local = definitionOf.get(node);
    if (local) return [local];
    if (node.callee.type !== 'MemberExpression') return [];
    const named = methods.get(calleeName(node)) || [];
    const own = named.filter((m) => m.file === file);
    return (own.length ? own : named).map((m) => m.fn);
}

const memo = new Map();
/** Set of { prefix, suffix } a function wraps around its first argument. */
function wraps(fn) {
    if (memo.has(fn)) return memo.get(fn);
    const found = new Map();
    memo.set(fn, found);
    let param = fn.params[0];
    if (param?.type === 'AssignmentPattern') param = param.left;
    if (param?.type !== 'Identifier') return found;
    const add = (prefix, suffix) => found.set(`${prefix}|${suffix}`, { prefix, suffix });
    // The parameter itself, or `key.replace(...)` of it.
    const isParam = (n) => n && ((n.type === 'Identifier' && n.name === param.name)
        || (n.type === 'CallExpression' && n.callee.property?.name === 'replace' && isParam(n.callee.object)));
    const visit = (node) => {
        if (node.type === 'TemplateLiteral' && node.expressions.length === 1 && isParam(node.expressions[0])) {
            const [head, tail] = node.quasis.map((q) => q.value.cooked);
            if (sections.some((s) => head.startsWith(`${s}.`))) add(head, tail);
        }
        if (node.type === 'CallExpression' && isParam(node.arguments[0])) {
            if (isLanguageT(node)) add('', '');
            else for (const next of targets(node, fileOf.get(fn))) {
                fileOf.has(next) || fileOf.set(next, fileOf.get(fn));
                for (const w of wraps(next).values()) add(w.prefix, w.suffix);
            }
        }
        children(node).forEach(visit);
    };
    visit(fn.body);
    return found;
}

// ---- the calls themselves ----

const literal = (n) => (n?.type === 'Literal' && typeof n.value === 'string' ? n.value
    : n?.type === 'TemplateLiteral' && !n.expressions.length ? n.quasis[0].value.cooked : null);
const isText = (n) => n?.type === 'TemplateLiteral' || (n?.type === 'Literal' && typeof n.value === 'string');

for (const { node, file } of calls) {
    const key = literal(node.arguments[0]);
    // A fallback sits second, or third behind the values to fill in.
    if (!key || !(isText(node.arguments[1]) || isText(node.arguments[2]))) continue;
    if (!/^[a-z][A-Za-z0-9]*(?:[._][A-Za-z0-9]+)*$/.test(key)) continue;
    const name = calleeName(node);
    const found = targets(node, file).flatMap((fn) => [...wraps(fn).values()]);
    const where = `${file}:${node.loc.start.line}`;
    if (dotted.test(key)) {
        if ((found.length || TRANSLATOR_NAMES.has(name)) && !has(key)) report(key, where);
        continue;
    }
    const added = found.filter((w) => w.prefix);
    if (added.length) {
        const full = added.map((w) => `${w.prefix}${key}${w.suffix}`);
        if (!full.some(has)) report(full[0], where);
    } else if (found.length || (TRANSLATOR_NAMES.has(name) && !definitionOf.has(node))) {
        // A helper whose section cannot be read: any section will do.
        if (!sections.some((s) => has(`${s}.${key}`))) report(`?.${key}`, where);
    }
}

for (const { node, file } of infos) {
    // The first two are keys; a third and fourth are their English.
    for (const element of node.value.elements.slice(0, 2)) {
        const key = literal(element);
        if (!key || !/^[A-Za-z][A-Za-z0-9_.]*$/.test(key)) continue;
        const full = dotted.test(key) ? key : `config.${key}`;
        if (/Info|Title|Message|Body/.test(key) && !has(full)) report(full, `${file}:${node.loc.start.line}`);
    }
}

if (missing.size) {
    console.error(`  ✗ ${missing.size} key(s) are asked for with a fallback and are not in locales/en.json:`);
    for (const [key, files] of [...missing].sort()) console.error(`      ${key}  (${[...new Set(files)].join(', ')})`);
    console.error('Add them to en.json and translate them, or the fallback shows in every language.');
    process.exit(1);
}
console.log('  ok every key asked for with a fallback is in locales/en.json');
