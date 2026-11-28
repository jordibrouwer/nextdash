'use strict';

/**
 * Two rules, on purpose: a name nothing declares (no-undef) and a variable
 * nothing reads (no-unused-vars). Style is not checked.
 *
 * The app has no module system: each file is a <script> tag, and what one
 * declares at its top level or puts on window another uses by name. Those
 * names are read from the files themselves, so a new file needs no entry here
 * and a misspelt name is still reported.
 */

const fs = require('node:fs');
const path = require('node:path');
const globals = require('globals');
const espree = require('espree');

function jsFiles(dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) jsFiles(full, out);
        else if (entry.name.endsWith('.js')) out.push(full);
    }
    return out;
}

// `global` is the usual name of the window argument of a file's wrapper.
const SHARED_OBJECTS = new Set(['window', 'global', 'globalThis']);

/** The names a set of classic scripts share with each other. */
function sharedNames(dirs) {
    const names = new Set();
    const addPattern = (p) => {
        if (p.type === 'Identifier') names.add(p.name);
    };
    const visit = (node) => {
        if (!node || typeof node.type !== 'string') return;
        // window.X = ..., global.X ||= ...
        if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression'
            && !node.left.computed && SHARED_OBJECTS.has(node.left.object.name)) {
            names.add(node.left.property.name);
        }
        // Object.assign(window, { X, Y })
        if (node.type === 'CallExpression' && node.callee.property?.name === 'assign'
            && SHARED_OBJECTS.has(node.arguments[0]?.name)) {
            node.arguments.slice(1).forEach((o) => o.properties?.forEach((p) => p.key && names.add(p.key.name)));
        }
        for (const key of Object.keys(node)) {
            const value = node[key];
            if (Array.isArray(value)) value.forEach(visit);
            else if (value && typeof value.type === 'string') visit(value);
        }
    };
    for (const file of dirs.flatMap((d) => jsFiles(path.join(__dirname, d)))) {
        const ast = espree.parse(fs.readFileSync(file, 'utf8'), { ecmaVersion: 'latest' });
        for (const statement of ast.body) {
            if (statement.type === 'VariableDeclaration') statement.declarations.forEach((d) => addPattern(d.id));
            if (statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration') names.add(statement.id.name);
        }
        visit(ast);
    }
    return Object.fromEntries([...names].map((n) => [n, 'writable']));
}

// Loaded from static/vendor by their own tags.
const vendorGlobals = { qrcode: 'readonly', uPlot: 'readonly' };

const rules = {
    'no-undef': 'error',
    // Only names inside a function or block: a top-level one may be another
    // file's. `_name` and a name taken out to keep the rest are on purpose.
    'no-unused-vars': ['error', {
        vars: 'local', args: 'none', caughtErrors: 'none', ignoreRestSiblings: true, varsIgnorePattern: '^_',
    }],
};

const script = (files, more) => ({
    files,
    languageOptions: {
        ecmaVersion: 'latest',
        sourceType: 'script',
        globals: { ...globals.browser, ...vendorGlobals, ...more },
    },
    // Comments in the source name rules of a fuller setup.
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    rules,
});

module.exports = [
    { ignores: ['**/node_modules/**', '.claude/**', 'dist/**', 'static/vendor/**', 'data/**', 'site/**', 'docs/**', 'playwright-report/**', 'test-results/**'] },
    script(['static/js/**/*.js', 'static/status/**/*.js'], {
        ...sharedNames(['static/js']),
        // Some files end with `if (typeof module !== 'undefined')` for the node tests.
        module: 'readonly',
    }),
    script(['extension/**/*.js'], {
        ...globals.webextensions,
        ...globals.serviceworker,
        ...sharedNames(['extension']),
        module: 'readonly',
    }),
    // Left from the old config page: every use sits behind `typeof
    // configManager !== 'undefined'`, which is now always false. Allowed in
    // these two files only, so a new use anywhere else is still reported.
    {
        files: ['static/js/shared/config-custom-themes.js', 'static/js/shared/config-favicon-prefetch.js'],
        languageOptions: { globals: { configManager: 'readonly' } },
    },
];
