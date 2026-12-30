import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../server/db.js';
import { createApp } from '../server/app.js';
import { CHOICE_FIELDS, normalizeConfig } from '../public/js/core/schema.js';
import { jsonBlueprint } from '../public/js/core/spec.js';
import { configurations, preset } from './helpers.js';

const publicDir = join(dirname(dirname(fileURLToPath(import.meta.url))), 'public');
const dir = mkdtempSync(join(tmpdir(), 'plstudio-'));
const file = join(dir, 'nested', 'test.db');
let store, server, port;

before(async () => {
  store = openStore(file);
  server = createApp({ store, publicDir });
  server.keepAliveTimeout = 0; // on a busy machine one test can take longer than the usual five seconds
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
});
after(() => { server.close(); server.closeAllConnections(); store.close(); rmSync(dir, { recursive: true }); });

const api = async (method, path, body) => {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  return { status: res.status, headers: res.headers, body: res.status === 204 ? null : await res.json() };
};
/** fetch normalizes paths and hides Host, so hostile requests go out raw. */
const raw = (path, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
  request({ port, host: '127.0.0.1', path, headers, method }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject).end();
});

test('a design is created, updated with history, and deleted', async () => {
  const config = preset('ferro');
  const made = await api('POST', '/api/languages', { config, code: { fib: 'x', evil: 5 } });
  assert.equal(made.status, 201);
  assert.deepEqual(made.body.config, config);
  assert.deepEqual(made.body.code, { fib: 'x' });
  const path = `/api/languages/${made.body.id}`;

  assert.equal((await api('PUT', path, { config, code: { fib: 'x' } })).body.revisions, 1, 'an unchanged save adds no revision');
  assert.equal((await api('PUT', path, { config: { ...config, memory: 'arc' } })).body.revisions, 2);
  const revisions = (await api('GET', `${path}/revisions`)).body;
  assert.deepEqual(revisions.map((r) => r.config.memory), ['arc', 'ownership']);

  assert.equal((await api('DELETE', path)).status, 204);
  assert.equal((await api('GET', path)).status, 404);
  assert.equal((await api('GET', `${path}/revisions`)).status, 404);
});

test('input is validated', async () => {
  assert.equal((await api('POST', '/api/languages', {})).status, 400);
  const { body } = await api('POST', '/api/languages', { config: { name: "'; DROP TABLE languages; --", blocks: 'nope' } });
  assert.equal(normalizeConfig(body.config).blocks, 'braces', 'the page replaces what it does not know');
  assert.equal((await api('GET', '/api/languages')).body.length, 1);
  assert.equal(await raw('/api/languages', { 'Content-Type': 'text/plain' }, 'POST'), 415);
  assert.equal((await api('POST', '/api/languages', { config: {}, code: { user: 'x'.repeat(600_000) } }).catch(() => ({ status: 413 }))).status, 413);
  assert.equal((await api('PATCH', '/api/languages')).status, 405);
  assert.equal((await api('GET', '/api/nope')).status, 404);
});

test('every option of every setting is stored, in the library, its history and the workspace', async () => {
  // One round per option index covers each option of each field at least once.
  const rounds = Math.max(...CHOICE_FIELDS.map((f) => f.options.length));
  const { body: made } = await api('POST', '/api/languages', { config: preset('aether') });
  for (let i = 0; i < rounds; i++) {
    const config = { name: `Round ${i}`, ext: `r${i}`, ...Object.fromEntries(CHOICE_FIELDS.map((f) => [f.key, f.options[i % f.options.length].value])) };
    const code = { user: `// ${i}`, crash: 'spawn App()' };
    const view = { step: 'concurrency', sample: 'crash', tab: 'grammar', pane: 'simulator', languageId: made.id, savedAt: 1000 + i };
    assert.deepEqual((await api('PUT', '/api/workspace', { config, code, ...view })).body, { config, code, ...view });
    assert.deepEqual((await api('GET', '/api/workspace')).body, { config, code, ...view });
    await api('PUT', `/api/languages/${made.id}`, { config, code });
    const { body } = await api('GET', `/api/languages/${made.id}`);
    assert.deepEqual([body.config, body.code], [config, code]);
    assert.deepEqual((await api('GET', `/api/languages/${made.id}/revisions`)).body[0].config, config);
    assert.deepEqual(normalizeConfig(body.config), config);
  }
  await api('DELETE', `/api/languages/${made.id}`);
});

test('a setting or option that is newer than the server is stored all the same', async () => {
  const config = { ...preset('aether'), concurrency: 'telepathy', brandNew: 'yes' };
  const { body } = await api('PUT', '/api/workspace', { config, code: { brandNewSample: 'x' }, step: 'brand-new' });
  assert.deepEqual([body.config, body.code, body.step], [config, { brandNewSample: 'x' }, 'brand-new']);
});

test('an exported blueprint holds the whole design', () => {
  for (const config of configurations(50, 5)) assert.deepEqual(normalizeConfig(JSON.parse(jsonBlueprint(config)).config), normalizeConfig(config));
});

test('the workspace keeps no more than plain choices', async () => {
  const { status, body } = await api('PUT', '/api/workspace', { config: { ...preset('sema'), typing: { deep: 1 }, 'bad key': 'x', blocks: 'x'.repeat(65) }, tab: ['score'], sample: 'fib', evil: { a: 1 } });
  assert.equal(status, 200);
  assert.deepEqual([body.config.name, body.sample, body.tab, body.evil, body.config.typing, body.config['bad key'], body.config.blocks], ['Sema', 'fib', undefined, undefined, undefined, undefined, undefined]);
});

test('data survives reopening the database', () => {
  const again = openStore(file);
  assert.equal(again.list().length, 1);
  assert.equal(again.workspace().config.name, 'Sema');
  again.close();
});

test('only public files are served, and only to this machine', async () => {
  assert.equal(await raw('/'), 200);
  assert.equal(await raw('/js/core/lexer.js'), 200);
  for (const path of ['/../package.json', '/%2e%2e/server/db.js', '/..%2fserver%2fdb.js', '/js', '/%00', '/%zz', '//evil']) assert.ok([400, 404].includes(await raw(path)), path);
  assert.equal(await raw('/', { Host: 'evil.example' }), 403);
  const res = await fetch(`http://127.0.0.1:${port}/`);
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
});

test('with a login everybody who knows it gets in, and nobody else', async () => {
  const guarded = createApp({ store, publicDir, login: { user: 'eciton', password: 'pässwort:7' } });
  await new Promise((r) => guarded.listen(0, '127.0.0.1', r));
  const get = (path, login, method = 'GET') => new Promise((resolve, reject) => {
    const headers = { Host: 'studio.example', ...(login !== undefined && { Authorization: login }) };
    request({ port: guarded.address().port, host: '127.0.0.1', path, headers, method, agent: false }, (res) => { res.resume(); resolve(res); }).on('error', reject).end();
  });
  const basic = (text) => `Basic ${Buffer.from(text).toString('base64')}`;
  try {
    for (const login of [undefined, '', 'Basic', 'Basic !', basic('eciton:'), basic('eciton:passwort:7'), basic('other:pässwort:7'), 'Bearer x']) {
      for (const [path, method] of [['/'], ['/js/core/lexer.js'], ['/api/languages'], ['/api/languages/x', 'DELETE']]) {
        const res = await get(path, login, method);
        assert.equal(res.statusCode, 401, `${login} ${path}`);
        assert.match(res.headers['www-authenticate'], /^Basic /);
      }
    }
    for (const path of ['/', '/api/languages']) assert.equal((await get(path, basic('eciton:pässwort:7'))).statusCode, 200);
  } finally { guarded.close(); guarded.closeAllConnections(); }
});
