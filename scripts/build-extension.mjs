#!/usr/bin/env node
// Build the browser extension for Chromium, Firefox and Safari from the one
// source tree in extension/.
//
//   node scripts/build-extension.mjs [chromium|firefox|safari|all] [--out DIR]
//
// extension/manifest.json stays the Chromium manifest, so extension/ can
// still be loaded unpacked as it is. The Firefox and Safari manifests are
// derived from it here. scripts/build-safari-app.mjs wraps the Safari folder in
// the Mac app that Safari installs it from. Each browser gets an unpacked folder and a zip under the output
// directory (dist/extension by default, not checked in). This script lives in
// scripts/ and never reaches main: users get the Firefox build signed from
// addons.mozilla.org, so only a release needs it.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'extension');

// Fixed once the add-on is first signed on addons.mozilla.org: Firefox keys
// storage, updates and the listing on it.
export const GECKO_ID = 'bookmark-saver@nextdash.cc';
// 140 is the ESR that knows data_collection_permissions.
export const GECKO_MIN_VERSION = '140.0';

// The first Safari where an extension can also ship outside the App Store,
// signed with a Developer ID.
export const SAFARI_MIN_VERSION = '18.4';

// Files in extension/ that are not part of the extension itself.
// safari.svg is the drawing its PNGs were made from.
const SKIP = new Set(['README.md', 'CHANGELOG.md', 'manifest.json', '.DS_Store', 'safari.svg']);
// Chromium and Safari get no sidebar.
const FIREFOX_ONLY = ['sidebar.html', 'sidebar.js', 'sidebar.css'];
// Safari draws the icon in one colour, from its transparency alone, in the
// toolbar and in its settings. The logo is an opaque square and came out blank,
// so there it gets one with the >_ cut out.
const SAFARI_ICON_SIZES = [16, 32, 48, 64, 96, 128];
const SAFARI_ONLY = SAFARI_ICON_SIZES.map((size) => `safari${size}.png`);

const LEFT_OUT = {
  chromium: [...FIREFOX_ONLY, ...SAFARI_ONLY],
  firefox: SAFARI_ONLY,
  safari: FIREFOX_ONLY,
};

/**
 * The helpers background.js loads with importScripts, in order. Firefox has
 * no importScripts in a background script, so its manifest lists them; read
 * from the call itself so the two lists cannot drift.
 */
export function backgroundHelperScripts(backgroundSource) {
  const call = backgroundSource.match(/importScripts\(([\s\S]*?)\)/);
  if (!call) throw new Error('background.js: no importScripts(...) call to read the helper list from');
  const files = [...call[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
  if (!files.length) throw new Error('background.js: importScripts(...) names no files');
  return files;
}

export function firefoxManifest(chromiumManifest, helperScripts) {
  const manifest = structuredClone(chromiumManifest);
  manifest.background = { scripts: [...helperScripts, 'background.js'] };
  manifest.sidebar_action = {
    default_panel: 'sidebar.html',
    default_title: 'nextDash',
    default_icon: manifest.action.default_icon,
    // Firefox would otherwise open it right after installing.
    open_at_install: false,
  };
  // Firefox's default policy upgrades every request to https, and a nextDash on
  // the home network is often plain http. This is that default without it.
  manifest.content_security_policy = { extension_pages: "script-src 'self'; object-src 'self'" };
  manifest.browser_specific_settings = {
    gecko: {
      id: GECKO_ID,
      strict_min_version: GECKO_MIN_VERSION,
      // The URL and title of what you save go to the nextDash server you set.
      // Mozilla counts any transfer out of the browser, also to your own server.
      // authenticationInfo is the write token, sent there if you entered one.
      data_collection_permissions: { required: ['authenticationInfo', 'browsingActivity'] },
    },
  };
  return manifest;
}

export function safariManifest(chromiumManifest, helperScripts) {
  const manifest = structuredClone(chromiumManifest);
  manifest.background = { scripts: [...helperScripts, 'background.js'] };
  // Safari has no address bar keyword; the code asks for chrome.omnibox first.
  delete manifest.omnibox;
  const icons = Object.fromEntries(SAFARI_ICON_SIZES.map((size) => [size, `icons/safari${size}.png`]));
  manifest.action.default_icon = icons;
  // The app around the extension takes its icon from the largest one: the logo.
  manifest.icons = { ...icons, 256: 'icons/icon256.png' };
  manifest.browser_specific_settings = { safari: { strict_min_version: SAFARI_MIN_VERSION } };
  return manifest;
}

const MANIFESTS = { firefox: firefoxManifest, safari: safariManifest };
export const TARGETS = ['chromium', ...Object.keys(MANIFESTS)];

function copyTree(from, to, skip) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (skip.has(entry.name)) continue;
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) copyTree(src, dest, skip);
    else fs.copyFileSync(src, dest);
  }
}

export function buildTarget(target, outDir) {
  const chromium = JSON.parse(fs.readFileSync(path.join(SRC, 'manifest.json'), 'utf8'));
  const derive = MANIFESTS[target];
  const manifest = derive
    ? derive(chromium, backgroundHelperScripts(fs.readFileSync(path.join(SRC, 'background.js'), 'utf8')))
    : chromium;

  const dir = path.join(outDir, target);
  fs.rmSync(dir, { recursive: true, force: true });
  copyTree(SRC, dir, new Set([...SKIP, ...LEFT_OUT[target]]));
  fs.writeFileSync(path.join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  for (const file of manifest.background.scripts || [manifest.background.service_worker]) {
    if (!fs.existsSync(path.join(dir, file))) throw new Error(`${target}: background file ${file} is missing`);
  }

  const zip = path.join(outDir, `nextdash-${target}-${manifest.version}.zip`);
  fs.rmSync(zip, { force: true });
  // Files at the root of the archive, as both stores expect.
  execFileSync('zip', ['-r', '-X', '-q', zip, '.'], { cwd: dir });
  return { dir, zip };
}

/** The bookmark-form copy must match static/ before it ships. */
export function checkBookmarkFormCopy() {
  execFileSync('sh', [path.join(ROOT, 'scripts', 'check-extension-bookmark-form.sh')], { stdio: 'inherit' });
}

function main(argv) {
  let target = 'all';
  let outDir = path.join(ROOT, 'dist', 'extension');
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--out') outDir = path.resolve(argv[++i]);
    else target = argv[i];
  }
  const targets = target === 'all' ? TARGETS : [target];
  for (const t of targets) {
    if (!TARGETS.includes(t)) {
      console.error(`unknown target "${t}" (${TARGETS.join(', ')} or all)`);
      process.exit(2);
    }
  }

  checkBookmarkFormCopy();

  for (const t of targets) {
    const { dir, zip } = buildTarget(t, outDir);
    console.log(`${t}: ${path.relative(ROOT, dir)}/ and ${path.relative(ROOT, zip)}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
