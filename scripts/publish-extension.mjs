/**
 * Send a new version of the Firefox extension to addons.mozilla.org.
 *
 *   npm run build:extension
 *   AMO_API_KEY=... AMO_API_SECRET=... node scripts/publish-extension.mjs [--dry-run]
 *
 * Does nothing when Mozilla has the version in extension/manifest.json already,
 * so raising that number is what sends an update to people. The workflow
 * .github/workflows/extension-firefox.yml runs this after a release.
 *
 * It talks to the API itself, so no third-party package sees the key.
 * API: https://mozilla.github.io/addons-server/topics/api/addons.html
 */
import { createHmac, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AMO = 'https://addons.mozilla.org/api/v5';

/** The text under "## <version>" in extension/CHANGELOG.md, or ''. */
export function releaseNotes(changelog, version) {
  const lines = changelog.split('\n');
  const start = lines.findIndex((line) => line.trim() === `## ${version}`);
  if (start < 0) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));
  return rest.slice(0, end < 0 ? undefined : end).join('\n').trim();
}

function compareVersions(a, b) {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const diff = (x[i] || 0) - (y[i] || 0);
    if (diff) return diff;
  }
  return 0;
}

// Good for one minute, so each request gets its own.
function token(key, secret) {
  const part = (data) => Buffer.from(JSON.stringify(data)).toString('base64url');
  const iat = Math.floor(Date.now() / 1000);
  const body = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ iss: key, jti: randomUUID(), iat, exp: iat + 60 })}`;
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}

export async function publish({
  base = AMO, key, secret, id, version, zip, changelog, reviewerNotes,
  dryRun = false, pause = 5000, tries = 120, log = console.log,
}) {
  if (!key || !secret) throw new Error('AMO_API_KEY and AMO_API_SECRET must both be set (see extension/README.md).');

  const call = async (method, route, body) => {
    const headers = { Authorization: `JWT ${token(key, secret)}` };
    const json = body && !(body instanceof FormData);
    if (json) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${base}${route}`, {
      method, headers, body: json ? JSON.stringify(body) : body, signal: AbortSignal.timeout(60_000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`addons.mozilla.org answered ${res.status} to ${method} ${route}: ${text.slice(0, 500)}`);
    return JSON.parse(text);
  };

  const versionsRoute = `/addons/addon/${encodeURIComponent(id)}/versions/`;
  // Newest first, and the ones still in review are in it.
  const { results } = await call('GET', `${versionsRoute}?filter=all_with_unlisted&page_size=50`);
  const known = results.map((v) => v.version);
  if (known.some((v) => compareVersions(v, version) === 0)) {
    log(`addons.mozilla.org has version ${version} already; nothing to send.`);
    return { outcome: 'nothing-new' };
  }
  const newer = known.find((v) => compareVersions(v, version) > 0);
  if (newer) throw new Error(`addons.mozilla.org has ${newer}, newer than ${version} in extension/manifest.json.`);

  const notes = releaseNotes(changelog, version);
  if (!notes) throw new Error(`extension/CHANGELOG.md has no "## ${version}" section; it is what people read about the update.`);

  if (dryRun) {
    log(`Dry run: would send version ${version} with these notes:\n\n${notes}`);
    return { outcome: 'would-submit' };
  }

  const form = new FormData();
  form.set('channel', 'listed');
  form.set('upload', new Blob([zip], { type: 'application/zip' }), `nextdash-firefox-${version}.zip`);
  let upload = await call('POST', '/addons/upload/', form);
  const { uuid } = upload;
  for (let i = 0; !upload.processed; i += 1) {
    if (i >= tries) throw new Error('addons.mozilla.org is still checking the package. No version was made; run this again later.');
    await new Promise((resolve) => { setTimeout(resolve, pause); });
    upload = await call('GET', `/addons/upload/${uuid}/`);
  }
  if (!upload.valid) {
    const errors = (upload.validation?.messages || []).filter((m) => m.type === 'error').map((m) => `- ${m.message}`);
    throw new Error(`addons.mozilla.org refused the package:\n${errors.join('\n')}`);
  }

  await call('POST', versionsRoute, {
    upload: uuid,
    // Address bar search and the sidebar are desktop only.
    compatibility: ['firefox'],
    release_notes: { 'en-US': notes },
    approval_notes: reviewerNotes,
  });
  log(`Version ${version} is with Mozilla. They mail you when it is public.`);
  return { outcome: 'submitted' };
}

async function main(argv) {
  const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
  const manifest = JSON.parse(read('dist/extension/firefox/manifest.json'));
  const { version } = JSON.parse(read('extension/manifest.json'));
  if (manifest.version !== version) throw new Error('dist/extension is from another version; run npm run build:extension first.');
  await publish({
    key: process.env.AMO_API_KEY,
    secret: process.env.AMO_API_SECRET,
    id: manifest.browser_specific_settings.gecko.id,
    version,
    zip: fs.readFileSync(path.join(ROOT, `dist/extension/nextdash-firefox-${version}.zip`)),
    changelog: read('extension/CHANGELOG.md'),
    reviewerNotes: read('scripts/firefox-reviewer-notes.md').trim(),
    dryRun: argv.includes('--dry-run'),
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
