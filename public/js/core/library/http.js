import { toBase64, writeJson } from '../formats.js';
import { PLError } from '../errors.js';
import { Bytes, NONE, dict, tuple, variant } from '../values.js';
import { sha256 } from './crypto.js';
import { lookAt } from './files.js';
import { Unpacker, SHORT, isBroken, pack, packMore } from './gzip.js';
import { both, close, connect, leave, lineOf, news, own, send, sayEnd, take } from './net.js';
import { Frames, MOST_HEAD, Refusal, Requests, accept, acceptsGzip, bytesFrame, canBePacked, chunk, closeFrame, encoded, extend, isHost, isToken, masked, mistake, phrase, pingFrame, plain, readable, shown, textFrame, utf8, visitorOf, wrongHeader } from './wire.js';

/**
 * What `http` needs from outside. Everything goes as bytes over the connections of `net.js`, so a program
 * that asks its own server runs both sides as they stand in the library. Other servers cannot be reached.
 */

const MOST_BODY = 100_000_000, MOST_STEPS = 10, LARGE = 1_000_000, SILENCE = 60_000, MOST_LATER = 1 << 16;
const some = (x) => (x === null ? NONE : variant('Some', x));
const pairsOf = (list) => list.map((p) => p.items);
const field = (struct, name) => struct.fields.get(name);

// ---- the side of the server

const hangUp = (rt) => rt.leave('normal');
function* writeAnswer(rt, line, status, headers, body, loc) {
  const why = yield* send(rt, line, line.http.answer(status, headers, body), loc);
  if (why) hangUp(rt);
  if (line.http.isOver) sayEnd(rt, line);
}
const requestOf = (rt, line, q, loc) => some(rt.construct(rt.ofLibrary('http', 'Request'), Object.entries({
  method: q.method === 'HEAD' ? 'GET' : q.method, path: q.path, query: dict(q.query, rt.how), headers: dict(q.headers, rt.how),
  body: rt.construct(rt.ofLibrary('http', 'Here'), [{ name: 'data', value: new Bytes(q.body) }], loc),
  peer: line.peer, target: q.target, number: q.hasMore ? line.http.count : 0,
}).map(([name, value]) => ({ name, value })), loc));

const GREETING = utf8('HTTP/1.1 100 Continue\r\n\r\n');
function* readRequest(rt, [n], loc) {
  const line = lineOf(rt, n), { http } = line;
  for (;;) {
    try {
      const request = http.next();
      if (request) return requestOf(rt, line, request, loc);
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      yield* writeAnswer(rt, line, e.status, [], utf8(e.message), loc);
    }
    if (http.takeGreeting()) yield* send(rt, line, GREETING, loc);
    const piece = take(line);
    if (piece === null) return NONE;
    if (piece === 'end') hangUp(rt);
    http.add(piece);
  }
}
function* nextPiece(rt, [n, request], loc) {
  const line = lineOf(rt, n), { http } = line;
  if (http.count !== request || http.isOver) return variant('Err', 'this request has its answer, so nobody reads its body any more');
  const due = rt.timer(SILENCE);
  try {
    for (;;) {
      const piece = http.pull();
      if (piece) return variant('Ok', piece === 'end' ? NONE : some(new Bytes(piece)));
      if (http.takeGreeting()) yield* send(rt, line, GREETING, loc);
      if (!(yield* news(rt, line, due, loc))) return variant('Err', `nothing more of the body came for ${SILENCE / 1000} s`);
      const data = take(line);
      if (data === 'end') return variant('Err', 'the other side went away in the middle of the body');
      http.add(data);
    }
  } catch (e) {
    if (e instanceof Refusal) return variant('Err', e.message);
    throw e;
  } finally { rt.cancel(due); }
}

const abandon = (rt, maker) => { rt.cut(rt.find(maker, null)); hangUp(rt); };
const response = (value) => [Number(field(value, 'status')), pairsOf(field(value, 'headers')), field(value, 'body').data];
/** How many bytes the body has that is made piece by piece, or null if nobody said it. */
const sizeOf = (value) => { const size = field(value, 'size'); return size.name === 'Some' ? Number(size.args[0]) : null; };
const hex = (data) => data.map((b) => b.toString(16).padStart(2, '0')).join('');
/** The same response, for somebody who can read gzip or not. What is made piece by piece is packed on its way. */
function packed(rt, [accepts, value]) {
  const [status, headers, body] = response(value), isMade = field(value, 'make').name === 'Some';
  if (field(value, 'socket').name === 'Some' || !canBePacked(status, headers, isMade ? null : body, isMade ? sizeOf(value) : body.length)) return tuple([value, false]);
  const packs = acceptsGzip(accepts), fields = new Map(value.fields);
  // The tag is no longer one for exactly these bytes.
  const tagged = headers.map(([name, x]) => [name, packs && name.toLowerCase() === 'etag' && x.startsWith('"') ? `W/${x}` : x]);
  fields.set('headers', [...tagged, ['vary', 'accept-encoding'], ...(packs ? [['content-encoding', 'gzip']] : [])].map(tuple));
  if (packs && !isMade) { rt.costs(body.length * 8); fields.set('body', new Bytes(pack(body))); }
  return tuple([{ ...value, fields }, packs && isMade]);
}
const handOn = (line) => { line.owner = null; };
function* writeFrame(rt, line, data, owner, loc) {
  const why = yield* send(rt, line, line.socket.isClient ? masked(data) : data, loc);
  if (why) leave(rt, owner, why);
}
function* hear(rt, [n, owner], loc) {
  const line = lineOf(rt, n);
  for (;;) {
    const found = line.socket.next();
    if (found?.send) {
      yield* writeFrame(rt, line, found.send, owner, loc);
      if (found.over === 'goodbye') leave(rt, owner);
      if (found.over) sayEnd(rt, line);
      else continue;
    }
    if (found?.text !== undefined) return some(found.text);
    const piece = take(line);
    if (piece === null) return NONE;
    if (piece === 'end') leave(rt, owner);
    line.socket.add(piece);
  }
}
/** Sends something over a WebSocket. After the last word nothing goes out any more. */
function* say(rt, n, data, owner, isLast, loc) {
  const line = lineOf(rt, n);
  if (line.socket.isOver) return;
  line.socket.isOver = isLast;
  yield* writeFrame(rt, line, data, owner, loc);
  if (isLast) sayEnd(rt, line);
}
/** Tells the connections of the running server that it is closing, each of them once, and gives how many there still are. */
function drain(rt) {
  const mine = rt.net.lines.filter((l) => l.server === rt.current && l.owner && !l.closed);
  for (const line of mine) if (line.told !== line.owner) { line.told = line.owner; line.owner.mailbox.push({ value: variant('Drain'), asked: null, loc: null }); }
  return Math.max(mine.length, rt.tasks.filter((t) => t.ref?.starter === rt.current && t.ref.actor.name === 'http.HttpConnection').length);
}

// ---- the side of the client

/** What went wrong with a request to another server. */
class Failed extends Error {
  /** Without a connection, no server has seen anything of the request. */
  constructor(why, isUnsent = false) { super(why); this.isUnsent = isUnsent; }
}
const fail = (why) => { throw new Failed(why); };
const bad = 'an address starts with http:// or https://';

function parseUrl(text) {
  const [, scheme, rest] = /^([^:/?#]*):\/\/([^#]*)/.exec(text) ?? fail(bad);
  if (!/^https?$/i.test(scheme)) fail(bad);
  const isSecure = scheme.length === 5, [, place, target] = /^([^/?]*)(.*)$/s.exec(rest);
  if (place.includes('@')) fail('a name and a password go into the header `authorization`, not into the address');
  if (!isHost(place)) fail(`\`${shown(place)}\` is no name of a host`);
  const [, host, digits] = /^(\[.*\]|[^:]*):?(\d*)$/.exec(place), port = digits ? Number(digits) : isSecure ? 443 : 80;
  if (!host) fail('the address has no host');
  if (port < 1 || port > 65535) fail(`there is no port ${digits}`);
  const at = (target.startsWith('/') ? target : `/${target}`).replace(/[^!-~]+/gu, (s) => utf8(s).map((b) => `%${b.toString(16).toUpperCase().padStart(2, '0')}`).join(''));
  const named = host.toLowerCase();
  return { isSecure, host: named.replace(/^\[|\]$/g, ''), port, target: at, place: port === (isSecure ? 443 : 80) ? named : `${named}:${port}` };
}
const shownUrl = (u) => `http${u.isSecure ? 's' : ''}://${u.place}${u.target}`;
/** Where a link on this page leads. */
const join = (u, to) => parseUrl(/^[^/?]*:/.test(to) ? to : new URL(to, shownUrl(u)).href);

const OWN = ['host', 'content-length', 'transfer-encoding', 'connection', 'expect'];
const has = (headers, name) => headers.some(([n]) => n.toLowerCase() === name);
function askedOf(value) {
  const asked = { method: field(value, 'method'), headers: pairsOf(field(value, 'headers')), body: field(value, 'body').data, timeout: Math.max(0, Number(field(value, 'timeout'))), follows: field(value, 'follow'), start: field(value, 'url'), steps: 0, size: undefined };
  return asked;
}
function checked(asked) {
  if (!isToken(asked.method) || asked.method === 'CONNECT') fail(`\`${shown(asked.method)}\` is no method for a request`);
  const why = wrongHeader(asked.headers, OWN);
  if (why) fail(why);
  asked.url = parseUrl(asked.start);
  return asked;
}
/** Whether an answer may be packed, and nobody has to know. Who asks for that, or for a part of something, gets what the server says. */
const unpacks = (asked) => asked.method !== 'HEAD' && !has(asked.headers, 'accept-encoding') && !has(asked.headers, 'range');
/** `size` is there for a body that comes in pieces, and null if nobody knows it. */
function headOf(asked, hopes) {
  let out = `${asked.method} ${asked.url.target} HTTP/1.1\r\nhost: ${asked.url.place}\r\n`;
  for (const [name, value] of [['user-agent', 'eciton'], ['accept', '*/*']]) if (!has(asked.headers, name)) out += `${name}: ${value}\r\n`;
  if (asked.size === null) out += 'transfer-encoding: chunked\r\n';
  else if (asked.size !== undefined || asked.body.length || ['POST', 'PUT', 'PATCH'].includes(asked.method)) out += `content-length: ${asked.size ?? asked.body.length}\r\n`;
  if (unpacks(asked)) out += 'accept-encoding: gzip\r\n';
  if (hopes) out += 'expect: 100-continue\r\n';
  for (const [name, value] of asked.headers) out += `${name}: ${value}\r\n`;
  return utf8(`${out}\r\n`);
}

/** One connection to a server, as whoever asks reads from it. */
function reach(rt, asked) {
  const { url } = asked;
  if (url.isSecure && ['localhost', '127.0.0.1', '::1'].includes(url.host)) fail('the simulator has no secure connections');
  const { number, why } = connect(rt, url.host, url.port);
  // The server that led here has seen the request.
  if (why) throw new Failed(why, !asked.steps);
  const line = lineOf(rt, number);
  own(rt, line);
  return { rt, line, came: [], due: null };
}
const within = (c, ms) => { c.rt.cancel(c.due); c.due = c.rt.timer(ms); };
const done = (c) => { c.rt.cancel(c.due); close(c.rt, c.line); };
/** Waits for more. False is the end. */
function* more(c, loc) {
  if (!(yield* news(c.rt, c.line, c.due, loc))) fail('it took too long');
  const piece = take(c.line);
  if (piece === 'end') return false;
  c.came = c.came.length ? extend(c.came, piece) : piece;
  return true;
}
const cut = 'the connection ended in the middle of the answer';
function* textLine(c, left, loc) {
  for (let from = 0; ;) {
    const end = c.came.indexOf(10, from);
    if ((end === -1 ? c.came.length : end) > left.size) fail('the head of the answer is too long');
    if (end !== -1) {
      const text = readable(c.came.slice(0, end)).replace(/\r$/, '');
      c.came = c.came.slice(end + 1);
      left.size -= end + 1;
      return text;
    }
    from = c.came.length;
    if (!(yield* more(c, loc))) fail(cut);
  }
}
const parts = (head, name) => head.headers.filter(([n]) => n === name).flatMap(([, v]) => v.split(',')).map((v) => v.trim());
function* nextHead(c, loc) {
  const left = { size: 4 * MOST_HEAD }, first = yield* textLine(c, left, loc);
  const status = Number(/^HTTP\/1\.. (\d{3})/.exec(first)?.[1] ?? 0);
  if (status < 100) fail('the answer is no HTTP');
  const headers = [];
  for (let line; (line = yield* textLine(c, left, loc));) {
    if (/^[ \t]/.test(line) && headers.length) { headers.at(-1)[1] += ` ${line.trim()}`; continue; }
    const at = line.indexOf(':');
    if (at < 1 || !isToken(line.slice(0, at))) fail('a header of the answer makes no sense');
    headers.push([line.slice(0, at).toLowerCase(), line.slice(at + 1).replace(/^[ \t]+|[ \t]+$/g, '')]);
  }
  return { status, headers };
}
const isEarly = (head) => head.status === 100 || (head.status > 101 && head.status < 200);
function* readHead(c, loc) { for (;;) { const head = yield* nextHead(c, loc); if (!isEarly(head)) return head; } }

/** What is still to come of an answer. `left` is null if only the end of the connection says it. */
function restOf(method, head) {
  if (head.status === 101) fail('the server wants to talk in another protocol');
  if (method === 'HEAD' || head.status === 204 || head.status === 304) return { left: 0 };
  const codings = parts(head, 'transfer-encoding').map((s) => s.toLowerCase());
  if (codings.length) return codings.join() === 'chunked' ? { left: 0, inPieces: true } : fail(`the answer is packed as \`${codings.join(', ')}\`, which nobody asked for`);
  const sizes = new Set(parts(head, 'content-length'));
  if (!sizes.size) return { left: null };
  const [size] = sizes;
  return sizes.size === 1 && /^\d{1,15}$/.test(size) ? { left: Number(size) } : fail('the answer has no clear length');
}
/** The next piece of a body, or null at its end. */
function* pieceOf(answer, loc) {
  const { packed: from } = answer;
  for (;;) {
    const came = yield* pieceAsItIs(answer, loc);
    if (!from) return came;
    // Some say it also about a body with nothing in it.
    if (!came) return from.isDone || from.isNew ? null : fail(SHORT);
    from.add(came);
    let piece;
    try { piece = from.next(); } catch (e) { throw isBroken(e) ? new Failed(e.message) : e; }
    if (piece.length) return piece;
  }
}
function* pieceAsItIs(answer, loc) {
  const { c, rest } = answer;
  if (rest.inPieces && !rest.left) {
    if (rest.hadOne && (yield* textLine(c, { size: MOST_HEAD }, loc))) fail('a piece of the answer is longer than it says');
    const size = (yield* textLine(c, { size: MOST_HEAD }, loc)).split(';')[0].trim();
    if (!/^[\da-fA-F]{1,12}$/.test(size)) fail('a piece of the answer has no size');
    Object.assign(rest, { left: parseInt(size, 16), hadOne: true });
    if (!rest.left) { while (yield* textLine(c, { size: MOST_HEAD }, loc)); rest.inPieces = false; }
  }
  if (rest.left === 0) return null;
  if (!c.came.length && !(yield* more(c, loc))) return rest.left === null ? null : fail(cut);
  const piece = rest.left === null || rest.left >= c.came.length ? c.came : c.came.slice(0, rest.left);
  c.came = c.came.slice(piece.length);
  if (rest.left !== null) rest.left -= piece.length;
  return piece;
}
function* whole(answer, loc) {
  const body = [];
  for (let piece; (piece = yield* pieceOf(answer, loc));) if (extend(body, piece).length > MOST_BODY) fail(`the answer has more than ${MOST_BODY / 1_000_000} MB`);
  done(answer.c);
  return { ...answer, body };
}
/** An answer about something that went wrong is read to its end. */
const opened = function* (answer, loc) { return answer.status >= 200 && answer.status < 300 ? { ...answer, body: [], isOpen: true } : yield* whole(answer, loc); };
function answerOf(asked, c, head) {
  const rest = restOf(asked.method, head), isPacked = unpacks(asked) && rest.left !== undefined && (rest.inPieces || rest.left !== 0) && parts(head, 'content-encoding').join() === 'gzip';
  // These two are about what nobody sees.
  const headers = isPacked ? head.headers.filter(([n]) => n !== 'content-encoding' && n !== 'content-length') : head.headers;
  return { ...head, headers, c, rest, packed: isPacked ? new Unpacker() : null, url: shownUrl(asked.url) };
}

/** Goes where an answer leads. If that is nowhere, it is given back. */
function follow(asked, answer) {
  const to = asked.follows && [301, 302, 303, 307, 308].includes(answer.status) && answer.headers.find(([n]) => n === 'location')?.[1];
  if (!to && to !== '') return answer;
  if (++asked.steps > MOST_STEPS) fail(`it was sent on more than ${MOST_STEPS} times`);
  let next;
  try { next = join(asked.url, to); } catch (e) { fail(`it leads to \`${shown(to)}\`, and ${e instanceof Failed ? e.message : bad}`); }
  done(answer.c);
  if ((answer.status === 303 && asked.method !== 'HEAD') || ((answer.status === 301 || answer.status === 302) && asked.method === 'POST')) {
    Object.assign(asked, { method: 'GET', body: [], size: undefined });
    asked.headers = asked.headers.filter(([n]) => !n.toLowerCase().startsWith('content-'));
  }
  if (next.place !== asked.url.place || next.isSecure !== asked.url.isSecure) asked.headers = asked.headers.filter(([n]) => !['authorization', 'cookie', 'proxy-authorization'].includes(n.toLowerCase()));
  asked.url = next;
  return null;
}
/** The first answer that leads nowhere else. */
function* go(rt, asked, loc) {
  for (;;) {
    const c = reach(rt, asked);
    within(c, asked.timeout);
    // Whoever does not want the body may answer before it is there, so what goes wrong here is no news yet.
    yield* send(rt, c.line, headOf(asked, false), loc);
    yield* send(rt, c.line, asked.body, loc);
    const last = follow(asked, answerOf(asked, c, yield* readHead(c, loc)));
    if (last) return last;
  }
}
/** Programs ask with `http.is_unreachable` whether a request can be sent again, and with `http.is_timeout` about the time. */
const UNSENT = 'cannot connect to ', LATE = [': it took too long', ': looking up its name took too long'];
/** What fails becomes an Err with the address in it. */
function* fetching(start, f, says = 'fetch') {
  try { return variant('Ok', yield* f()); } catch (e) {
    if (e instanceof Failed) return variant('Err', `${e.isUnsent ? UNSENT : `cannot ${says} `}${start}: ${e.message}`);
    throw e;
  }
}
const page = (rt, a, loc) => rt.construct(rt.ofLibrary('http', 'Response'), Object.entries({ status: a.status, headers: a.headers.map(([n, v]) => tuple([n, v])), body: new Bytes(a.body), url: a.url, socket: NONE, make: NONE, size: NONE }).map(([name, value]) => ({ name, value })), loc);
/** The number of an answer that is still coming, or 0, and what is there of it. */
function numbered(rt, answer, loc) {
  const all = rt.exchanges ??= [];
  return tuple([answer.isOpen ? all.push(answer) : 0, page(rt, answer, loc)]);
}

// A body that is made while it goes out. `stage` is open, complete, refused, or failed with a reason.
const going = (rt, n) => rt.exchanges[n - 1];
function* setOut(rt, asked, loc) {
  const g = { asked, c: reach(rt, asked), stage: 'open', sent: 0, head: null };
  const hopes = asked.size === null || asked.size >= LARGE;
  within(g.c, asked.timeout);
  yield* send(rt, g.c.line, headOf(asked, hopes), loc);
  if (hopes) {
    const soon = rt.timer(1000);
    yield* news(rt, g.c.line, soon, loc);
    if (g.c.line.size && !soon.done) { const head = yield* nextHead(g.c, loc); if (!isEarly(head)) Object.assign(g, { head, stage: 'refused' }); }
    rt.cancel(soon);
  }
  rt.cancel(g.c.due);
  return g;
}
/** An answer like 200 can begin while the body is still on its way, and any other means that the rest is for nobody. */
function* listen(g, loc) {
  if (g.head || !(g.c.line.size || g.c.line.ended || g.c.came.length)) return;
  if (!g.c.line.size && !g.c.came.length) fail('the server hung up before it had the whole body');
  within(g.c, g.asked.timeout);
  const head = yield* nextHead(g.c, loc);
  g.c.rt.cancel(g.c.due);
  if (!isEarly(head)) g.head = head;
  if (g.head?.status >= 300) g.stage = 'refused';
}
function* put(rt, g, data, loc) {
  if (g.stage !== 'open') return;
  try {
    g.sent += data.length;
    if (typeof g.asked.size === 'number' && g.sent > g.asked.size) fail(`the body has more than the ${g.asked.size} bytes that it should have`);
    yield* listen(g, loc);
    if (g.stage === 'open' && data.length) yield* send(rt, g.c.line, g.asked.size === null ? chunk(data) : data, loc);
    yield* listen(g, loc);
  } catch (e) {
    if (!(e instanceof Failed)) throw e;
    g.stage = e;
  }
}
function* endBody(rt, g, loc) {
  if (g.stage !== 'open') return;
  if (typeof g.asked.size === 'number' && g.sent !== g.asked.size) { g.stage = new Failed(`the body has only ${g.sent} of its ${g.asked.size} bytes`); return; }
  if (g.asked.size === null) yield* send(rt, g.c.line, utf8('0\r\n\r\n'), loc);
  yield* listen(g, loc);
  if (g.stage === 'open') g.stage = 'complete';
}
const cutMaker = (rt, g) => { if (g.stage !== 'open' && g.maker) { rt.cut(g.maker); g.maker = null; } };

function* beginRequest(rt, [value, size], loc) {
  const asked = askedOf(value);
  asked.size = size < 0 ? null : Number(size);
  return yield* fetching(asked.start, function* () {
    if (['GET', 'HEAD', 'OPTIONS', 'TRACE'].includes(asked.method)) fail(`a body in pieces needs a method like \`PUT\` or \`POST\`, and this is \`${asked.method}\``);
    return (rt.exchanges ??= []).push(yield* setOut(rt, checked(asked), loc));
  });
}
function* endRequest(rt, [n, why, isWhole], loc) {
  const g = going(rt, n);
  if (g.stage === 'open' && why) { done(g.c); return variant('Err', why); }
  return yield* fetching(g.asked.start, function* () {
    yield* endBody(rt, g, loc);
    if (g.stage instanceof Failed) throw g.stage;
    within(g.c, g.asked.timeout);
    let last = follow(g.asked, answerOf(g.asked, g.c, g.head ?? (yield* readHead(g.c, loc))));
    if (!last && g.asked.size !== undefined) { rt.exchanges[n - 1] = yield* setOut(rt, g.asked, loc); return NONE; }
    last ??= yield* go(rt, g.asked, loc);
    return some(numbered(rt, isWhole ? yield* whole(last, loc) : yield* opened(last, loc), loc));
  });
}

/** Asks a server to go on as a WebSocket. */
function* dial(rt, [value], loc) {
  const asked = askedOf(value);
  return yield* fetching(asked.start, function* () {
    const [, scheme, rest] = /^([^:]*):\/\/(.*)$/s.exec(asked.start) ?? [];
    const why = wrongHeader(asked.headers, [...OWN, 'upgrade', 'sec-websocket-key', 'sec-websocket-version', 'sec-websocket-extensions']);
    if (why) fail(why);
    if (!/^(ws|http)s?$/i.test(scheme ?? '')) fail('an address starts with ws:// or wss://');
    asked.url = parseUrl(`http${/^(wss|https)$/i.test(scheme) ? 's' : ''}://${rest}`);
    const c = reach(rt, asked), key = toBase64(new Bytes([...crypto.getRandomValues(new Uint8Array(16))]));
    within(c, asked.timeout);
    yield* send(rt, c.line, utf8(`GET ${asked.url.target} HTTP/1.1\r\nhost: ${asked.url.place}\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-version: 13\r\nsec-websocket-key: ${key}\r\n${asked.headers.map(([n, v]) => `${n}: ${v}\r\n`).join('')}\r\n`), loc);
    const head = yield* readHead(c, loc);
    rt.cancel(c.due);
    if (head.status !== 101) fail(`the server answers ${head.status} ${phrase(head.status)}`.trimEnd());
    const says = (name, word) => parts(head, name).some((v) => v.toLowerCase() === word);
    if (!says('upgrade', 'websocket') || !says('connection', 'upgrade') || parts(head, 'sec-websocket-accept').join() !== accept(key)) fail('the server does not speak WebSocket');
    if (parts(head, 'sec-websocket-extensions').length) fail('the server wants an extension that nobody asked for');
    const wanted = asked.headers.filter(([n]) => n.toLowerCase() === 'sec-websocket-protocol').flatMap(([, v]) => v.split(',')).map((s) => s.trim());
    const other = parts(head, 'sec-websocket-protocol').find((p) => !wanted.includes(p));
    if (other !== undefined) fail(`the server wants to speak \`${shown(other)}\`, which nobody asked for`);
    c.line.socket = new Frames(c.came, true);
    handOn(c.line);
    return rt.net.lines.indexOf(c.line) + 1;
  }, 'open a WebSocket at');
}

/** Only asked for a connection that speaks HTTP/2, and there is none. */
export const ONLY_HTTP2 = new Set(['begin_many', 'hear_many', 'await_many', 'next_of_many', 'works_on', 'hands_on', 'ended_one', 'write_one', 'begin_one', 'has_maker', 'write_part', 'end_one', 'has_room', 'part_of', 'flush_many', 'rest_of_many', 'drain_many', 'look_at_many'].map((name) => `http.${name}`));

export const HTTP = {
  ...Object.fromEntries(Object.entries(both).map(([name, fn]) => [`http.${name}`, fn])),
  'http.as_json': (rt, [value], loc, type, vars) => writeJson(rt, value, loc, vars?.get('A')),
  'http.is_unreachable': (rt, [error]) => error.startsWith(UNSENT),
  'http.is_timeout': (rt, [error]) => LATE.some((l) => error.endsWith(l)),
  'http.phrase': (rt, [status]) => phrase(Number(status)),
  'http.length_of': (rt, [data]) => data.data.length,
  'http.joined': (rt, [all]) => { const out = []; for (const b of all) extend(out, b.data); rt.costs(out.length); return new Bytes(out); },
  // Time stands still while something works here, so nobody's limit is over.
  'http.hold_limit': () => 0, 'http.go_on_with_limit': () => undefined,

  'http.begin': (rt, [n]) => { const line = lineOf(rt, n); line.http = new Requests(line.peer); line.server = rt.current.ref?.starter; },
  'http.read': readRequest,
  'http.pack': packed,
  'http.pack_more': (rt, [known, pieces, isLast]) => { const all = []; for (const b of [...pieces].reverse()) extend(all, b.data); rt.costs(all.length * 8); return tuple(packMore(known.data, all, isLast).map((data) => new Bytes(data))); },
  'http.tag_of': (rt, [data]) => `"${hex(sha256(data.data).slice(0, 16))}"`,
  'http.visitor_of': (rt, [peer]) => visitorOf(peer),
  'http.crypto_sum': (rt, [data]) => hex(sha256(data.data)),
  'http.cut_out': (rt, [data, from, to]) => new Bytes(data.data.slice(Number(from), Number(to))),
  'http.look_at': (rt, [path]) => { const found = lookAt(rt, path); return variant('Ok', some(found && tuple(found))); },
  'http.cut': (rt, [who]) => rt.cut(rt.find(who, null)),
  'http.check': (rt, [value], loc) => { const [status, headers] = response(value), why = mistake(status, headers) ?? (sizeOf(value) < 0 ? 'a body cannot have less than no bytes' : null); if (why) throw new PLError(why, loc); },
  'http.write': (rt, [n, value], loc) => writeAnswer(rt, lineOf(rt, n), ...response(value), loc),
  'http.is_stale': (rt, [n]) => lineOf(rt, n).http.isStale(),
  'http.first_look': () => 30_000,
  'http.is_many': () => false, // that is HTTP/2, which nobody speaks without a secure connection
  'http.answers': () => undefined, // hashes are done at once here, so nobody leaves meanwhile
  'http.look_again': () => undefined, // whoever looks here always sees what is there
  'http.drain': drain,
  'http.is_last': (rt, [n]) => { const { http } = lineOf(rt, n), was = http.isLast; http.isLast = true; return was; },
  'http.is_idle': (rt, [n]) => lineOf(rt, n).http.isIdle(),
  *'http.upgrade'(rt, [n, value], loc) {
    const line = lineOf(rt, n), [, headers] = response(value), hello = line.http.upgrade(headers);
    if (!hello) { yield* writeAnswer(rt, line, 426, [['upgrade', 'websocket'], ['sec-websocket-version', '13']], utf8('this address speaks WebSocket'), loc); return false; }
    if (yield* send(rt, line, hello, loc)) hangUp(rt);
    line.socket = new Frames(line.http.came, false);
    handOn(line);
    return true;
  },
  'http.take_over': (rt, [n]) => { const line = lineOf(rt, n); own(rt, line); line.told = null; },
  *'http.begin_pieces'(rt, [n, value], loc) {
    const line = lineOf(rt, n), [status, headers] = response(value), [head, hasBody] = line.http.beginPieces(status, headers, sizeOf(value));
    if (yield* send(rt, line, head, loc)) hangUp(rt);
    if (hasBody) handOn(line); else if (line.http.isOver) sayEnd(rt, line);
    return hasBody;
  },
  'http.next_piece': nextPiece,
  *'http.write_piece'(rt, [n, data, maker], loc) { const line = lineOf(rt, n); if (yield* send(rt, line, line.http.piece(data.data), loc)) abandon(rt, maker); },
  *'http.end_pieces'(rt, [n, maker], loc) {
    const line = lineOf(rt, n);
    if (yield* send(rt, line, line.http.endPieces(), loc)) abandon(rt, maker);
    if (line.http.isOver) sayEnd(rt, line);
    rt.cut(rt.find(maker, null));
    handOn(line);
  },
  'http.listen_for_end': (rt, [n, maker]) => {
    const line = lineOf(rt, n);
    while (line.http.came.length < MOST_LATER) {
      const piece = take(line);
      if (piece === null) return true;
      if (piece === 'end') abandon(rt, maker);
      line.http.add(piece);
    }
    return false;
  },
  'http.hear': hear,
  'http.send_text': (rt, [n, text, owner], loc) => say(rt, n, textFrame(text), owner, false, loc),
  'http.send_bytes': (rt, [n, data, owner], loc) => say(rt, n, bytesFrame(data.data), owner, false, loc),
  'http.ping': (rt, [n, owner], loc) => say(rt, n, pingFrame(), owner, false, loc),
  'http.close': (rt, [n, code, owner], loc) => say(rt, n, closeFrame(Number(code)), owner, true, loc),
  'http.is_over': (rt, [n]) => lineOf(rt, n).socket.isOver,

  'http.exchange': (rt, [value], loc) => { const asked = askedOf(value); return fetching(asked.start, function* () { return page(rt, yield* whole(yield* go(rt, checked(asked), loc), loc), loc); }); },
  'http.open_answer': (rt, [value], loc) => { const asked = askedOf(value); return fetching(asked.start, function* () { return numbered(rt, yield* opened(yield* go(rt, checked(asked), loc), loc), loc); }); },
  *'http.next_of_answer'(rt, [n], loc) {
    const answer = n ? rt.exchanges[n - 1] : null;
    if (!answer?.isOpen) return variant('Ok', NONE);
    try {
      within(answer.c, 30_000);
      const piece = yield* pieceOf(answer, loc);
      rt.cancel(answer.c.due);
      if (!piece) { done(answer.c); answer.isOpen = false; }
      return variant('Ok', some(piece && new Bytes(piece)));
    } catch (e) {
      if (!(e instanceof Failed)) throw e;
      done(answer.c);
      answer.isOpen = false;
      return variant('Err', e.message);
    }
  },
  'http.close_answer': (rt, [n]) => { const answer = n ? rt.exchanges[n - 1] : null; if (answer?.isOpen) { done(answer.c); answer.isOpen = false; } },
  'http.dial': dial,
  'http.begin_request': beginRequest,
  'http.makes_body': (rt, [n]) => { const g = going(rt, n); g.maker = rt.current; return g.stage === 'open'; },
  *'http.send_piece'(rt, [n, data], loc) { const g = going(rt, n); if (!g?.asked) return; yield* put(rt, g, data.data, loc); cutMaker(rt, g); },
  *'http.end_body'(rt, [n], loc) { const g = going(rt, n); if (!g?.asked) return; yield* endBody(rt, g, loc); cutMaker(rt, g); },
  'http.end_request': endRequest,
};
