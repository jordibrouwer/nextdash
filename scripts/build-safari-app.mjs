#!/usr/bin/env node
// Build the Mac app that carries the Safari extension. Safari installs
// extensions from apps only.
//
//   node scripts/build-safari-app.mjs [--out DIR]
//
// Needs a Mac with Xcode. Apple's packager makes the Xcode project from
// dist/extension/safari on every run, so there is no project to keep up to
// date by hand; change scripts/build-extension.mjs or extension/ instead.
//
// The app is signed with the first "Apple Development" certificate in the
// keychain, or the one NEXTDASH_SAFARI_IDENTITY names. That is enough for your
// own Mac. Without a certificate it is signed ad hoc, and Safari only takes it
// with "Allow unsigned extensions" on.

import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTarget, checkBookmarkFormCopy, SAFARI_MIN_VERSION } from './build-extension.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const XCODE = '/Applications/Xcode.app/Contents/Developer';

export const APP_NAME = 'nextDash';
// Fixed: Safari keys the extension's settings and permissions on it.
export const BUNDLE_ID = 'cc.nextdash.bookmark-saver';
// The oldest macOS that runs SAFARI_MIN_VERSION.
const MACOS_MIN_VERSION = '13.0';

// xcode-select often points at the command line tools, which have neither the
// packager nor xcodebuild.
const env = { ...process.env };
if (!env.DEVELOPER_DIR && fs.existsSync(XCODE)) env.DEVELOPER_DIR = XCODE;

function run(command, args) {
  try {
    return execFileSync(command, args, { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    process.stderr.write(`${error.stdout || ''}${error.stderr || ''}`);
    throw new Error(`${command} ${args[0]} failed`);
  }
}

/** The certificate to sign with and its team, or null when there is none. */
function signingIdentity() {
  const wanted = process.env.NEXTDASH_SAFARI_IDENTITY || 'Apple Development';
  const line = run('security', ['find-identity', '-v', '-p', 'codesigning'])
    .split('\n').find((entry) => entry.includes(wanted));
  const [, hash, name] = line?.match(/([0-9A-F]{40}) "(.+)"/) || [];
  if (!hash) {
    if (process.env.NEXTDASH_SAFARI_IDENTITY) throw new Error(`no signing certificate matches "${wanted}"`);
    return null;
  }
  // The team is in the certificate; the code after the name is not the team.
  const pems = run('security', ['find-certificate', '-a', '-c', name, '-p'])
    .match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) || [];
  const certificate = pems.map((pem) => new X509Certificate(pem))
    .find((cert) => cert.fingerprint.replaceAll(':', '') === hash);
  const team = certificate?.subject.match(/^OU=(.+)$/m)?.[1];
  if (!team) throw new Error(`no team in the certificate "${name}"`);
  return { hash, name, team };
}

/**
 * The packager ends the app's id in the app's name, whatever it was given, and
 * Xcode refuses an extension whose id does not start with its app's.
 */
function useBundleId(project) {
  const file = ['project.xcproj', 'project.pbxproj'].map((name) => path.join(project, name)).find(fs.existsSync);
  const source = fs.readFileSync(file, 'utf8');
  const given = `${BUNDLE_ID.slice(0, BUNDLE_ID.lastIndexOf('.'))}.${APP_NAME}`;
  const fixed = source.replace(new RegExp(`${given.replaceAll('.', '\\.')}(?![\\w.-])`, 'g'), BUNDLE_ID);
  if (fixed === source && !source.includes(`${BUNDLE_ID}"`)) throw new Error('no app id found in the Xcode project');
  fs.writeFileSync(file, fixed);
}

function main(argv) {
  if (process.platform !== 'darwin') throw new Error('the Safari app can only be built on a Mac');
  const outDir = argv[0] === '--out' ? path.resolve(argv[1]) : path.join(ROOT, 'dist', 'extension');

  checkBookmarkFormCopy();
  const { dir } = buildTarget('safari', outDir);
  const { version } = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));

  const work = path.join(outDir, 'safari-xcode');
  fs.rmSync(work, { recursive: true, force: true });
  run('xcrun', ['safari-web-extension-packager', dir,
    '--project-location', work, '--app-name', APP_NAME, '--bundle-identifier', BUNDLE_ID,
    '--swift', '--macos-only', '--copy-resources', '--no-open', '--no-prompt', '--force']);

  useBundleId(path.join(work, APP_NAME, `${APP_NAME}.xcodeproj`));

  const identity = signingIdentity();
  const signing = identity
    ? [`CODE_SIGN_IDENTITY=${identity.hash}`, `DEVELOPMENT_TEAM=${identity.team}`]
    : ['CODE_SIGN_IDENTITY=-', 'DEVELOPMENT_TEAM='];
  const derived = path.join(work, 'build');
  run('xcodebuild', ['-project', path.join(work, APP_NAME, `${APP_NAME}.xcodeproj`),
    '-scheme', APP_NAME, '-configuration', 'Release', '-destination', 'generic/platform=macOS',
    '-derivedDataPath', derived, '-quiet', 'build', 'CODE_SIGN_STYLE=Manual', ...signing,
    `MARKETING_VERSION=${version}`, `CURRENT_PROJECT_VERSION=${version}`,
    `MACOSX_DEPLOYMENT_TARGET=${MACOS_MIN_VERSION}`]);

  const app = path.join(outDir, `${APP_NAME}.app`);
  fs.rmSync(app, { recursive: true, force: true });
  // Moved, not copied: Safari lists every copy macOS has seen.
  fs.renameSync(path.join(derived, 'Build', 'Products', 'Release', `${APP_NAME}.app`), app);
  run('codesign', ['--verify', '--deep', '--strict', app]);

  console.log(`safari app: ${path.relative(ROOT, app)} (${version}, Safari ${SAFARI_MIN_VERSION} or later)`);
  console.log(identity ? `signed with ${identity.name}` : 'signed ad hoc: turn on "Allow unsigned extensions" in Safari');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
