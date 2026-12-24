/**
 * The upload of a new extension version to addons.mozilla.org, against a small
 * stand-in for its API. Checked: a version Mozilla has is left alone, a new one
 * goes up whole (package, notes, desktop only), and anything doubtful stops
 * before a version is made, since a version number can be used once.
 *
 * Run with: node tests/publish-extension.test.mjs
 */
import assert from 'node:assert';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { publish, releaseNotes } from '../scripts/publish-extension.mjs';

const KEY = 'user:1:2';
const SECRET = 'not-a-real-secret';
const CHANGES = '# Changes\n\n## 0.10\n\n- Search is quicker.\n- A fix.\n\n## 0.9\n\n- Older.\n';

function amo({ versions = ['0.2'], upload = {}, status = {} } = {}) {
  const seen = { made: null, file: '', polls: 0 };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const send = (code, data) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };

    const [scheme, token] = String(req.headers.authorization).split(' ');
    const [head, claims, sig] = token.split('.');
    const good = createHmac('sha256', SECRET).update(`${head}.${claims}`).digest('base64url');
    const { iss, iat, exp } = JSON.parse(Buffer.from(claims, 'base64url'));
    if (scheme !== 'JWT' || sig !== good || iss !== KEY || exp - iat > 300) return send(401, { detail: 'no' });

    const url = new URL(req.url, 'http://x');
    if (status[`${req.method} ${url.pathname}`]) return send(status[`${req.method} ${url.pathname}`], { detail: 'stand-in says no' });
    if (req.method === 'GET' && url.pathname.endsWith('/versions/')) {
      assert.strictEqual(url.searchParams.get('filter'), 'all_with_unlisted', 'versions in review count too');
      return send(200, { next: null, results: versions.map((version) => ({ version })) });
    }
    if (req.method === 'POST' && url.pathname === '/addons/upload/') {
      seen.file = body.toString('latin1');
      return send(201, { uuid: 'u1', processed: false, valid: false });
    }
    if (url.pathname === '/addons/upload/u1/') {
      seen.polls += 1;
      return send(200, { uuid: 'u1', processed: seen.polls > 1, valid: true, validation: { messages: [] }, ...upload });
    }
    if (req.method === 'POST' && url.pathname.endsWith('/versions/')) {
      seen.made = JSON.parse(body);
      return send(201, { version: '0.10', edit_url: 'https://example.test/edit' });
    }
    return send(404, {});
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({
    seen, close: () => server.close(), base: `http://127.0.0.1:${server.address().port}`,
  })));
}

async function run(options, overrides = {}) {
  const fake = await amo(options);
  try {
    const result = await publish({
      base: fake.base, key: KEY, secret: SECRET, id: 'a@b', version: '0.10', zip: Buffer.from('PK-package'),
      changelog: CHANGES, reviewerNotes: 'How to test', pause: 1, log: () => {}, ...overrides,
    }).catch((error) => ({ error }));
    return { ...result, seen: fake.seen };
  } finally {
    fake.close();
  }
}

assert.strictEqual(releaseNotes(CHANGES, '0.10'), '- Search is quicker.\n- A fix.');
assert.strictEqual(releaseNotes(CHANGES, '0.1'), '', '0.1 is not 0.10');

let r = await run();
assert.strictEqual(r.error, undefined, r.error?.stack);
assert.strictEqual(r.outcome, 'submitted', '0.10 is newer than 0.2');
assert.ok(r.seen.file.includes('PK-package') && /name="channel"\r\n\r\nlisted/.test(r.seen.file));
assert.deepStrictEqual(r.seen.made, {
  upload: 'u1',
  compatibility: ['firefox'],
  release_notes: { 'en-US': '- Search is quicker.\n- A fix.' },
  approval_notes: 'How to test',
});

r = await run({ versions: ['0.10', '0.2'] });
assert.strictEqual(r.outcome, 'nothing-new');
assert.strictEqual(r.seen.file, '');

r = await run({}, { dryRun: true });
assert.strictEqual(r.outcome, 'would-submit');
assert.strictEqual(r.seen.file, '', 'a dry run sends nothing');

for (const [why, options, overrides, message] of [
  ['an older version', { versions: ['0.11'] }, {}, /0\.11/],
  ['no release notes', {}, { changelog: '# Changes\n' }, /CHANGELOG\.md/],
  ['no keys', {}, { secret: '' }, /AMO_API_SECRET/],
  ['a wrong key', {}, { secret: 'other' }, /401/],
  ['no answer about versions', { status: { 'GET /addons/addon/a%40b/versions/': 500 } }, {}, /500/],
  ['a package Mozilla refuses', { upload: { processed: true, valid: false, validation: { messages: [{ type: 'error', message: 'Bad manifest' }] } } }, {}, /Bad manifest/],
  ['a check that never ends', { upload: { processed: false } }, { tries: 3 }, /still checking/],
]) {
  r = await run(options, overrides);
  assert.match(String(r.error?.message), message, why);
  assert.strictEqual(r.seen.made, null, `${why}: no version is made`);
}

console.log('extension publish: ok');
