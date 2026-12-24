/**
 * The extension build: one source tree, a Chromium, a Firefox and a Safari
 * package.
 *
 * Firefox runs background.js as a plain background script, without
 * importScripts, so its manifest has to list the helpers that call loads, in
 * the same order; Safari's does the same. The list is read from background.js;
 * this test builds the targets into a temporary folder and checks that the Firefox manifest carries
 * exactly those files, that the Chromium one is the source manifest, and that
 * Firefox gets its gecko settings, and that neither asks for any site at
 * install time.
 *
 * Run with: node tests/build-extension.test.mjs
 */
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  backgroundHelperScripts,
  buildTarget,
  GECKO_ID,
  GECKO_MIN_VERSION,
  SAFARI_MIN_VERSION,
} from '../scripts/build-extension.mjs';

const source = JSON.parse(readFileSync('extension/manifest.json', 'utf8'));
const helpers = backgroundHelperScripts(readFileSync('extension/background.js', 'utf8'));
const out = mkdtempSync(join(tmpdir(), 'nextdash-extension-build-'));

try {
  const chromium = buildTarget('chromium', out);
  const firefox = buildTarget('firefox', out);
  const safari = buildTarget('safari', out);

  const builtChromium = JSON.parse(readFileSync(join(chromium.dir, 'manifest.json'), 'utf8'));
  assert.deepStrictEqual(builtChromium, source, 'the Chromium manifest is the source manifest');

  const ff = JSON.parse(readFileSync(join(firefox.dir, 'manifest.json'), 'utf8'));
  assert.deepStrictEqual(ff.background, { scripts: [...helpers, 'background.js'] });
  assert.ok(helpers.includes('save-common.js') && helpers.includes('i18n.js'), `helpers read: ${helpers}`);
  const sf = JSON.parse(readFileSync(join(safari.dir, 'manifest.json'), 'utf8'));
  for (const manifest of [builtChromium, ff, sf]) {
    assert.strictEqual(manifest.host_permissions, undefined, 'no site is asked for at install');
    assert.deepStrictEqual(manifest.optional_host_permissions, ['http://*/*', 'https://*/*']);
    assert.ok(!manifest.permissions.includes('tabs'), 'no browsing-history warning');
  }
  assert.strictEqual(ff.browser_specific_settings.gecko.id, GECKO_ID);
  assert.strictEqual(ff.browser_specific_settings.gecko.strict_min_version, GECKO_MIN_VERSION);
  assert.deepStrictEqual(ff.browser_specific_settings.gecko.data_collection_permissions.required, ['authenticationInfo', 'browsingActivity']);
  // This key alone makes addons.mozilla.org offer it on Android, with no way
  // to untick it there. Address bar search and the sidebar are desktop only.
  assert.strictEqual(ff.browser_specific_settings.gecko_android, undefined);
  // Firefox's own default adds upgrade-insecure-requests, which turns an
  // http://192.168.x.x server into https and so into "not reachable".
  assert.strictEqual(ff.content_security_policy?.extension_pages, "script-src 'self'; object-src 'self'");
  assert.deepStrictEqual(ff.commands, source.commands, 'both shortcuts carry over');
  assert.strictEqual(ff.sidebar_action.default_panel, 'sidebar.html');
  assert.strictEqual(ff.sidebar_action.default_title, 'nextDash');
  assert.deepStrictEqual(ff.sidebar_action.default_icon, source.action.default_icon);
  assert.strictEqual(ff.sidebar_action.open_at_install, false);
  assert.strictEqual(builtChromium.sidebar_action, undefined);
  for (const file of ['sidebar.html', 'sidebar.js', 'sidebar.css']) {
    assert.ok(existsSync(join(firefox.dir, file)), `${file} in the Firefox package`);
    assert.ok(!existsSync(join(chromium.dir, file)), `${file} stays out of the Chromium package`);
  }

  assert.deepStrictEqual(sf.background, { scripts: [...helpers, 'background.js'] });
  assert.deepStrictEqual(sf.browser_specific_settings, { safari: { strict_min_version: SAFARI_MIN_VERSION } });
  assert.deepStrictEqual(sf.commands, source.commands, 'the shortcuts carry over to Safari');
  // Safari has neither; a leftover key is a warning in its settings.
  assert.strictEqual(sf.omnibox, undefined);
  assert.strictEqual(sf.sidebar_action, undefined);
  assert.ok(!existsSync(join(safari.dir, 'sidebar.html')), 'no sidebar in the Safari package');
  // Safari colours the icon by its transparency: the opaque logo came out
  // as a blank square.
  for (const icon of Object.values(sf.action.default_icon)) {
    assert.match(icon, /\/safari\d+\.png$/);
    for (const other of [chromium, firefox]) assert.ok(!existsSync(join(other.dir, icon)), `${icon} is for Safari only`);
  }
  for (const icon of [...Object.values(sf.icons), ...Object.values(sf.action.default_icon)]) assert.ok(existsSync(join(safari.dir, icon)), `${icon} in the Safari package`);

  for (const target of [chromium, firefox, safari]) {
    assert.ok(existsSync(target.zip), `${target.zip} written`);
    assert.ok(!existsSync(join(target.dir, 'README.md')), 'README stays out of the package');
    const listing = execFileSync('unzip', ['-Z1', target.zip], { encoding: 'utf8' }).split('\n');
    assert.ok(listing.includes('manifest.json'), 'manifest.json at the root of the zip');
  }

  console.log('extension build: ok');
} finally {
  rmSync(out, { recursive: true, force: true });
}
