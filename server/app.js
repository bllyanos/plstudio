import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { DEFAULT_CONFIG, cleanExt, cleanName } from '../public/js/core/schema.js';

const MAX_BODY = 512 * 1024;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json; charset=utf-8',
};
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

const isLoopback = (host = '') => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);

const hash = (text) => createHash('sha256').update(text).digest();
/** Compares hashes, so the time says nothing about how much of a guess was right. */
const isLogin = ({ user, password }, header = '') => {
  const [, encoded = ''] = /^Basic +([\w+/=-]+)$/i.exec(header) ?? [];
  return timingSafeEqual(hash(Buffer.from(encoded, 'base64')), hash(`${user}:${password}`));
};

async function readJson(req) {
  // Requiring JSON also keeps other websites from posting forms to this local server.
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'Send JSON');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, 'This design is too large to save');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* reported below */ }
  throw new HttpError(400, 'Body must be a JSON object');
}

/**
 * The server checks the shape of what it stores, not the vocabulary. The page can be newer than the
 * running server, and a choice must never be dropped because the server has not heard of it.
 * The page ignores whatever it does not know when it reads this back.
 */
const isWord = (value) => typeof value === 'string' && /^[\w-]{1,64}$/.test(value);
const isChoice = ([key, value]) => /^[a-z][A-Za-z]{0,39}$/.test(key) && typeof value === 'string' && value.length <= 64;
const pick = (raw, keep) => Object.fromEntries(Object.entries(raw && typeof raw === 'object' ? raw : {}).filter(keep).slice(0, 300));

function cleanDesign(body) {
  if (!body.config || typeof body.config !== 'object') throw new HttpError(400, 'Missing config');
  return {
    config: { ...pick(body.config, isChoice), name: cleanName(body.config.name) || DEFAULT_CONFIG.name, ext: cleanExt(body.config.ext) || DEFAULT_CONFIG.ext },
    code: pick(body.code, ([key, value]) => isWord(key) && typeof value === 'string'),
  };
}

const cleanWorkspace = (body) => ({
  ...pick(body, ([key, value]) => isChoice([key, value]) || typeof value === 'number'),
  ...cleanDesign(body),
});

/**
 * Without a login only this computer gets in, under a name of its own. With one, anybody who knows it does.
 * @param {{store: ReturnType<import('./db.js').openStore>, publicDir: string, login?: {user: string, password: string}}} options
 */
export function createApp({ store, publicDir, login }) {
  const found = (value) => { if (!value) throw new HttpError(404, 'Not found'); return value; };
  const routes = [
    ['GET', /^\/api\/languages$/, () => store.list()],
    ['POST', /^\/api\/languages$/, async (req) => store.create(cleanDesign(await readJson(req))), 201],
    ['GET', /^\/api\/languages\/([\w-]+)$/, (req, id) => found(store.get(id))],
    ['PUT', /^\/api\/languages\/([\w-]+)$/, async (req, id) => found(store.update(id, cleanDesign(await readJson(req))))],
    ['DELETE', /^\/api\/languages\/([\w-]+)$/, (req, id) => { found(store.remove(id)); return null; }, 204],
    ['GET', /^\/api\/languages\/([\w-]+)\/revisions$/, (req, id) => { found(store.get(id)); return store.revisions(id); }],
    ['GET', /^\/api\/workspace$/, () => store.workspace()],
    ['PUT', /^\/api\/workspace$/, async (req) => { store.setWorkspace(cleanWorkspace(await readJson(req))); return store.workspace(); }],
  ];

  async function api(req, res, path) {
    const matching = routes.filter(([, pattern]) => pattern.test(path));
    if (!matching.length) throw new HttpError(404, 'Not found');
    const route = matching.find(([method]) => method === req.method);
    if (!route) throw new HttpError(405, 'Method not allowed');
    const [, pattern, handler, status = 200] = route;
    const result = await handler(req, ...pattern.exec(path).slice(1));
    res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
    res.end(status === 204 ? undefined : JSON.stringify(result));
  }

  async function asset(req, res, path) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
    const file = normalize(join(publicDir, path === '/' ? 'index.html' : path));
    if (!file.startsWith(publicDir + sep)) throw new HttpError(404, 'Not found');
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) throw new HttpError(404, 'Not found');
    const etag = `"${info.size.toString(36)}-${Math.trunc(info.mtimeMs).toString(36)}"`;
    const headers = { ...SECURITY_HEADERS, ETag: etag, 'Cache-Control': extname(file) === '.woff2' ? 'public, max-age=31536000' : 'no-cache' };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return; }
    res.writeHead(200, { ...headers, 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'Content-Length': info.size });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file).on('error', () => res.destroy()).pipe(res);
  }

  return createServer(async (req, res) => {
    try {
      // A page on another domain can point its DNS at 127.0.0.1; its Host header gives it away.
      // With a login that does not matter: a browser has none for that other domain.
      if (login ? !isLogin(login, req.headers.authorization) : !isLoopback(req.headers.host)) throw new HttpError(login ? 401 : 403, login ? 'Log in first' : 'Forbidden');
      let path;
      try { path = decodeURIComponent(req.url.split('?', 1)[0]); } catch { throw new HttpError(400, 'Bad request'); }
      if (path.includes('\0')) throw new HttpError(400, 'Bad request');
      await (path.startsWith('/api/') ? api(req, res, path) : asset(req, res, path));
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      if (res.headersSent) { res.destroy(); return; }
      // The rest of an oversized body is still on its way, so this connection cannot be reused.
      res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': MIME['.json'], ...(status === 413 && { Connection: 'close' }), ...(status === 401 && { 'WWW-Authenticate': 'Basic realm="PL Studio", charset="UTF-8"', 'Cache-Control': 'no-store' }) });
      res.end(JSON.stringify({ error: status === 500 ? 'Internal error' : e.message }));
    }
  });
}
