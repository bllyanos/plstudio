import { toBase64 } from '../formats.js';
import { Bytes } from '../values.js';

/**
 * HTTP/1.1 and WebSocket as bytes, for both sides, and nothing about actors. It is as strict as Eciton
 * itself: what two programs could read in two ways is refused.
 */

const SMALL_BODY = 1_000_000; // what is larger comes in pieces
export const MOST_HEAD = 64 * 1024;
const MOST_HEADERS = 100, MOST_SIZE_LINE = 1024, MOST_TEXT = 10_000_000;

export const utf8 = (s) => [...new TextEncoder().encode(s)];
/** A text, or null if the bytes are none. */
export const textOf = (data) => { try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(new Uint8Array(data)); } catch { return null; } };
/** What is not UTF-8 is read as Latin-1, which is what the web once used for headers. */
export const readable = (data) => textOf(data) ?? data.map((b) => String.fromCharCode(b)).join('');
/** Adds many at once. A spread of them all could be too much for one call. */
export const extend = (to, more) => { for (let i = 0; i < more.length; i++) to.push(more[i]); return to; };
const find = (all, what, from) => { for (let i = all.indexOf(what[0], from); i !== -1; i = all.indexOf(what[0], i + 1)) if (what.every((b, j) => all[i + j] === b)) return i; return -1; };
const LINE = [13, 10], HEAD = [13, 10, 13, 10];

export class Refusal extends Error { constructor(status, why) { super(why); this.status = status; } }
const bad = (why, status = 400) => { throw new Refusal(status, why); };

export const isToken = (s) => /^[\w!#$%&'*+.^`|~-]+$/.test(s);
// eslint-disable-next-line no-control-regex
export const isPlain = (s) => !/[\0-\x08\x0a-\x1f\x7f]/.test(s);
export const isHost = (s) => /^(\[[\da-fA-F:.]+\]|(%[\da-fA-F]{2}|[\w.~!$&'()*+,;=-])*)(:\d*)?$/.test(s);
export const shown = (s) => JSON.stringify(s).slice(1, -1);
const says = (value, what) => (value ?? '').split(',').some((v) => v.trim().toLowerCase() === what);

/** Turns `%20` into what it stands for, and in a query `+` into a space. */
function decoded(s, isQuery) {
  if (/%(?![\da-fA-F]{2})/.test(s)) bad('a % in the address needs two digits after it');
  try { return decodeURIComponent(isQuery ? s.replaceAll('+', ' ') : s); } catch { return bad('the address is no text in UTF-8'); }
}
export const plain = (s) => { try { return decoded(s, false); } catch { return s; } };
export const encoded = (s) => utf8(s).map((b) => (/[\w.~-]/.test(String.fromCharCode(b)) ? String.fromCharCode(b) : `%${b.toString(16).toUpperCase().padStart(2, '0')}`)).join('');
function pathOf(s) {
  const parts = s.split('/').filter(Boolean).map((p) => decoded(p, false));
  if (parts.some((p) => p.includes('\0') || p.split(/[/\\]/).some((x) => x === '..' || x === '.'))) bad('the address leads out of itself');
  return parts;
}
const queryOf = (s) => s.split('&').filter(Boolean).map((p) => { const [, name, value = ''] = /^([^=]*)=?(.*)$/s.exec(p); return [decoded(name, true), decoded(value, true)]; });

const canHaveBody = (status) => status !== 204 && status !== 304;
const isOwn = (name) => ['content-length', 'transfer-encoding', 'connection'].includes(name.toLowerCase());

/** What one connection sent so far, and what has to be known for the answer. */
export class Requests {
  constructor(peer) { Object.assign(this, { peer, came: [], seen: 0, stage: 'head', left: 0, head: null, body: [], isPulled: false, count: 0, greets: false, isHead: false, stays: true, isOld: false, key: null, hasNews: true, checks: 0, isOver: false, isLast: false, hasChunks: false }); }

  add(data) { this.hasNews = true; if (!this.isOver) extend(this.came, data); }

  strictly(f) { try { return f(); } catch (e) { if (e instanceof Refusal) this.stays = false; throw e; } }

  /** The next request, if all of it is there. */
  next() { return this.isOver || this.isPulled ? null : this.strictly(() => this.step()); }

  step() {
    for (;;) {
      if (this.stage === 'head') {
        while (this.came[0] === 13 && this.came[1] === 10) { this.came.splice(0, 2); this.seen = 0; } // some send an empty line after a body
        const end = find(this.came, HEAD, this.seen);
        if ((end === -1 ? this.came.length : end) > MOST_HEAD) {
          this.isHead = false;
          bad(...(find(this.came.slice(0, MOST_HEAD), LINE, 0) === -1 ? ['the address is too long', 414] : ['the headers are too long', 431]));
        }
        if (end === -1) { this.seen = Math.max(0, this.came.length - 3); return null; }
        const head = this.came.slice(0, end);
        this.came = this.came.slice(end + 4);
        this.seen = 0;
        this.begin(head);
      } else if (this.stage === 'body') {
        if (this.left > SMALL_BODY) return this.giveEarly();
        if (this.came.length < this.left) return null;
        this.body = this.came.slice(0, this.left);
        this.came = this.came.slice(this.left);
        return this.done();
      } else if (this.stage === 'size') {
        const line = this.line();
        if (line === null) return null;
        const digits = line.split(';')[0].replace(/[ \t]+$/, '');
        if (!/^[\da-fA-F]{1,15}$/.test(digits)) bad('a chunk does not say how long it is');
        this.left = parseInt(digits, 16);
        this.stage = this.left ? 'chunk' : 'trailer';
        if (this.left > SMALL_BODY - this.body.length && !this.isPulled) return this.giveEarly();
      } else if (this.stage === 'chunk') {
        if ((this.isPulled && this.left > 0) || this.came.length < this.left + 2) return null;
        if (this.came[this.left] !== 13 || this.came[this.left + 1] !== 10) bad('a chunk is longer than it says');
        extend(this.body, this.came.slice(0, this.left));
        this.came = this.came.slice(this.left + 2);
        this.stage = 'size';
      } else {
        const line = this.line(); // after the last chunk, nobody reads them
        if (line === null) return null;
        if (line === '') return this.done();
      }
    }
  }

  /** The request, while its body is still on its way. */
  giveEarly() { this.isPulled = true; this.count++; return { ...this.head, body: [], hasMore: true }; }

  /** The next piece of the body of the request that was given last: bytes, null if it is not here yet, or 'end'. */
  pull() {
    if (!this.isPulled) return 'end';
    if (this.body.length) { const { body } = this; this.body = []; return body; }
    return this.strictly(() => {
      if ((this.stage === 'size' || this.stage === 'trailer' || (this.stage === 'chunk' && !this.left)) && this.step()) return 'end';
      if (this.stage !== 'body' && this.stage !== 'chunk') return null;
      const piece = this.came.slice(0, this.left);
      if (!piece.length) return null;
      this.left -= piece.length;
      this.came = this.came.slice(piece.length);
      if (this.stage === 'body' && !this.left) this.done();
      return piece;
    });
  }

  line() {
    const end = find(this.came, LINE, this.seen);
    if ((end === -1 ? this.came.length : end) > MOST_SIZE_LINE) bad('a line between the chunks is too long');
    if (end === -1) { this.seen = Math.max(0, this.came.length - 1); return null; }
    this.seen = 0;
    const line = textOf(this.came.slice(0, end));
    this.came = this.came.slice(end + 2);
    return line ?? bad('a line between the chunks is no text');
  }

  done() {
    Object.assign(this, { stage: 'head', checks: 0, greets: false });
    if (!this.isPulled) this.count++;
    this.isPulled = false;
    const request = { ...this.head, body: this.body, hasMore: false };
    this.body = [];
    this.head = null;
    return request;
  }

  /** Reads the first line and the headers. */
  begin(data) {
    Object.assign(this, { isHead: false, stays: false, key: null });
    const lines = readable(data).split('\n'), last = lines.pop();
    if (lines.some((l) => !l.endsWith('\r'))) bad('a line ends in another way than the others');
    const [start, ...rest] = [...lines.map((l) => l.slice(0, -1)), last];
    const first = start.split(' '), [method, whole, version] = first;
    if (first.length !== 3 || !isToken(method) || !/^HTTP\/\d\.\d$/.test(version)) bad('the first line has to be like `GET / HTTP/1.1`');
    if (version[5] !== '1') bad('only HTTP/1.1 and HTTP/1.0 are spoken here', 505);
    const isOld = version === 'HTTP/1.0';
    Object.assign(this, { isHead: method === 'HEAD', isOld });

    const headers = new Map();
    for (const [i, line] of rest.entries()) {
      if (i === MOST_HEADERS) bad('there are too many headers', 431);
      const [, name, value] = /^([^:]*):(.*)$/s.exec(line)?.map((s) => s.replace(/^[ \t]+|[ \t]+$/g, '')) ?? bad('a header needs a `:`');
      if (!isToken(line.slice(0, line.indexOf(':'))) || !isPlain(value)) bad('a header has a character that cannot be there');
      const key = name.toLowerCase();
      if (headers.has(key) && ['host', 'content-length', 'transfer-encoding'].includes(key)) bad('a header is there twice');
      headers.set(key, headers.has(key) ? `${headers.get(key)}${key === 'cookie' ? '; ' : ', '}${value}` : value);
    }
    const header = (name) => headers.get(name);
    if (!isOld && !headers.has('host')) bad('the header `host` is missing');
    if (headers.has('host') && !isHost(header('host'))) bad('the header `host` names no host');
    if (method === 'CONNECT') bad('this is no proxy', 501);
    if (!isOld && headers.has('expect') && header('expect').toLowerCase() !== '100-continue') bad('only `100-continue` can be expected', 417);

    const [how, size] = [header('transfer-encoding'), header('content-length')];
    let [stage, left] = ['body', 0];
    if (how !== undefined) {
      if (size !== undefined) bad('the length of the body is said in two ways');
      if (isOld) bad('HTTP/1.0 has no `transfer-encoding`');
      const all = how.split(',').map((x) => x.trim().toLowerCase());
      if (all.indexOf('chunked') !== all.length - 1) bad('`transfer-encoding` has to end with `chunked`, and say it once');
      if (all.length > 1) bad('a body can only be `chunked`', 501);
      stage = 'size';
    } else if (size !== undefined) {
      if (!/^\d+$/.test(size)) bad('`content-length` has to be a number');
      left = Number(size);
      if (!Number.isSafeInteger(left)) bad('the body is too long', 413);
    }

    // Proxies are sent the whole address. Then that says the host, and not the header.
    const [, host, at] = /^https?:\/\/([^/?]*)(.*)$/si.exec(whole) ?? [null, null, whole];
    if (host !== null && (!host || host.startsWith(':') || !isHost(host))) bad('the address names no host');
    const target = at || '/';
    if (!/^[/?]/.test(target) && !(target === '*' && method === 'OPTIONS')) bad('the address has to begin with a `/`');
    if (target.includes('#') || !isPlain(target)) bad('the address has a character that cannot be there');
    const cut = target.indexOf('?');
    const path = target === '*' ? [] : pathOf(cut === -1 ? target : target.slice(0, cut)), query = queryOf(cut === -1 ? '' : target.slice(cut + 1));

    const key = header('sec-websocket-key');
    const wantsSocket = !isOld && method === 'GET' && says(header('upgrade'), 'websocket') && says(header('connection'), 'upgrade') && header('sec-websocket-version') === '13';
    this.key = wantsSocket && /^[A-Za-z\d+/]{22}==$/.test(key ?? '') ? key : null;
    this.greets = !isOld && says(header('expect'), '100-continue') && !(stage === 'body' && !left);
    this.stays = isOld ? says(header('connection'), 'keep-alive') : !says(header('connection'), 'close');
    if (host !== null) headers.set('host', host);
    this.head = { method, target: whole, path, query, headers: [...headers] };
    Object.assign(this, { stage, left });
  }

  /** Whether the other side waits to hear that its body is welcome. True only once. */
  takeGreeting() { const { greets } = this; this.greets = false; return greets && !this.came.length; }

  /** The answer to the last request. After it, `isOver` says whether the connection has to be closed. */
  answer(status, headers, given) {
    const body = status === 205 ? [] : given;
    const kind = !body.length ? '' : textOf(body) !== null ? 'text/plain; charset=utf-8' : 'application/octet-stream';
    const out = this.start(status, headers, kind, `content-length: ${body.length}\r\n`);
    return canHaveBody(status) && !this.isHead ? extend(out, body) : out;
  }

  /** The beginning of an answer whose body is made piece by piece, and whether there will be one. */
  beginPieces(status, headers, size = null) {
    this.stays &&= !this.isOld || size !== null; // otherwise only the end of the connection says where that body ends
    this.hasChunks = !this.isOld && size === null;
    const hasBody = canHaveBody(status) && status !== 205 && !this.isHead;
    return [this.start(status, headers, 'application/octet-stream', size !== null ? `content-length: ${size}\r\n` : this.isOld ? '' : 'transfer-encoding: chunked\r\n'), hasBody];
  }

  /** One without anything in it would be the end. */
  piece(data) { return !this.hasChunks || !data.length ? data : chunk(data); }

  endPieces() { this.isOver ||= this.isLast; this.hasNews = true; return this.hasChunks ? utf8('0\r\n\r\n') : []; }

  start(status, headers, kind, length) {
    this.hasNews = true;
    this.stays &&= !this.isPulled; // nobody reads the rest of a body after the answer
    this.isOver = !this.stays || this.isLast;
    const has = (name) => headers.some(([n]) => n.toLowerCase() === name);
    let out = `HTTP/1.1 ${status} ${phrase(status)}\r\n`;
    for (const [name, value] of headers) if (!isOwn(name)) out += `${name}: ${value}\r\n`;
    if (canHaveBody(status)) out += (kind && !has('content-type') ? `content-type: ${kind}\r\n` : '') + length;
    if (!has('date')) out += `date: ${new Date().toUTCString()}\r\n`;
    return utf8(`${out}connection: ${this.isOver ? 'close' : 'keep-alive'}${has('upgrade') ? ', upgrade' : ''}\r\n\r\n`);
  }

  /** Says that the connection goes on as a WebSocket, if the last request asked for that. */
  upgrade(headers) {
    if (!this.key || this.isOver) return null;
    let out = `HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: ${accept(this.key)}\r\n`;
    for (const [name, value] of headers) if (!isOwn(name) && !['upgrade', 'sec-websocket-accept', 'sec-websocket-extensions'].includes(name.toLowerCase())) out += `${name}: ${value}\r\n`;
    return utf8(`${out}\r\n`);
  }

  isIdle() { return this.isOver || (!this.head && !this.came.length); }

  /** Somebody looks now and then: is it silent, or does a request take ages to arrive? */
  isStale() {
    const isSilent = !this.hasNews;
    this.hasNews = false;
    this.checks = this.head || this.came.length || this.isOver ? this.checks + 1 : 0;
    return isSilent || this.checks > (this.head ? 10 : 1);
  }
}

export const chunk = (data) => extend(extend(utf8(`${data.length.toString(16)}\r\n`), data), LINE);

/** What is wrong with the headers of a program. */
export function wrongHeader(headers, own = []) {
  for (const [name, value] of headers) {
    if (!isToken(name)) return `\`${shown(name)}\` cannot be the name of a header`;
    if (own.includes(name.toLowerCase())) return `the header \`${name}\` is set by itself`;
    if (!isPlain(value)) return `the header \`${name}\` has a character that cannot be there: \`${shown(value)}\``;
  }
  return null;
}
export const mistake = (status, headers) => (status < 200 || status > 599 ? `the status of a response goes from 200 to 599, and this is ${status}` : wrongHeader(headers));

const PHRASES = {
  200: 'OK', 201: 'Created', 202: 'Accepted', 203: 'Non-Authoritative Information', 204: 'No Content', 205: 'Reset Content', 206: 'Partial Content', 207: 'Multi-Status', 208: 'Already Reported', 226: 'IM Used',
  300: 'Multiple Choices', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified', 305: 'Use Proxy', 307: 'Temporary Redirect', 308: 'Permanent Redirect',
  400: 'Bad Request', 401: 'Unauthorized', 402: 'Payment Required', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 406: 'Not Acceptable', 407: 'Proxy Authentication Required', 408: 'Request Timeout', 409: 'Conflict', 410: 'Gone', 411: 'Length Required', 412: 'Precondition Failed', 413: 'Content Too Large', 414: 'URI Too Long', 415: 'Unsupported Media Type', 416: 'Range Not Satisfiable', 417: 'Expectation Failed', 418: "I'm a teapot", 421: 'Misdirected Request', 422: 'Unprocessable Content', 423: 'Locked', 424: 'Failed Dependency', 425: 'Too Early', 426: 'Upgrade Required', 428: 'Precondition Required', 429: 'Too Many Requests', 431: 'Request Header Fields Too Large', 451: 'Unavailable For Legal Reasons',
  500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout', 505: 'HTTP Version Not Supported', 506: 'Variant Also Negotiates', 507: 'Insufficient Storage', 508: 'Loop Detected', 511: 'Network Authentication Required',
};

/** What is shorter goes out as it is: it fits into one packet anyway. */
const WORTH_PACKING = 1024;
const SMALLER = /^text\/|\+(json|xml)$|^font\/ttf$|^image\/x-icon$|^application\/(javascript|json|ndjson|x-ndjson|xml|yaml|wasm|x-www-form-urlencoded|rtf)$/;
/** Whether an answer gets smaller if it is packed, and nobody says that it should stay as it is. `body` is null for one that is made piece by piece. */
export function canBePacked(status, headers, body, size) {
  if ((size !== null && size < WORTH_PACKING) || !canHaveBody(status) || status === 205 || status === 206) return false;
  const all = headers.map(([name, value]) => [name.toLowerCase(), value.toLowerCase()]);
  if (all.some(([name, value]) => name === 'content-encoding' || name === 'content-range' || (name === 'cache-control' && value.includes('no-transform')))) return false;
  const kind = all.find(([name]) => name === 'content-type')?.[1];
  return kind === undefined ? body !== null && textOf(body) !== null : SMALLER.test(kind.split(';')[0].trim());
}
/** Whether the header `accept-encoding` has gzip in it. `gzip;q=0` says that it is not wanted. */
export function acceptsGzip(all) {
  const quality = (name) => {
    const [, ...more] = all.split(',').map((one) => one.split(';').map((s) => s.trim())).find(([own]) => own.toLowerCase() === name) ?? [];
    return all.split(',').some((one) => one.split(';')[0].trim().toLowerCase() === name) ? Number(more.find((p) => /^q=/i.test(p))?.slice(2) ?? 1) > 0 : null;
  };
  return (quality('gzip') ?? quality('*')) === true;
}
/** Who is on the other side, without a port. Of an IPv6 address only what belongs to one place. */
export function visitorOf(peer) {
  const isOld = (s) => /^\d{1,3}(\.\d{1,3}){3}$/.test(s) && s.split('.').every((n) => Number(n) < 256);
  const old = peer.replace(/:\d+$/, '');
  if (isOld(old)) return old;
  let whole;
  // The address of a page is written in the shortest way, here as in every browser.
  const shortest = (ip) => new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  try { whole = shortest(/^\[(.*)\]:\d+$/.exec(peer)?.[1] ?? peer.replace(/^\[|\]$/g, '')); } catch { return peer; }
  const [, high, low] = /^::ffff:([\da-f]+):([\da-f]+)$/.exec(whole) ?? [];
  if (low) return [high, low].flatMap((h) => { const n = parseInt(h, 16); return [n >> 8, n & 255]; }).join('.');
  const [front, back] = whole.split('::'), groups = front ? front.split(':') : [], end = back ? back.split(':') : [];
  while (back !== undefined && groups.length + end.length < 8) groups.push('0');
  return shortest(`${[...groups, ...end].slice(0, 4).join(':')}::`);
}
export const phrase = (status) => PHRASES[status] ?? '';

// ---- WebSocket, RFC 6455

const [TEXT, BINARY, CLOSE, PING, PONG] = [1, 2, 8, 9, 10];
const inBytes = (n, count) => Array.from({ length: count }, (_, i) => Math.floor(n / 2 ** (8 * (count - 1 - i))) % 256);
const numberOf = (data) => data.reduce((n, b) => n * 256 + b, 0);
const frame = (code, data) => extend([0x80 | code, ...(data.length < 126 ? [data.length] : data.length < 65536 ? [126, ...inBytes(data.length, 2)] : [127, ...inBytes(data.length, 8)])], data);
export const textFrame = (s) => frame(TEXT, utf8(s));
export const bytesFrame = (data) => frame(BINARY, data);
export const pingFrame = () => frame(PING, []);
export const closeFrame = (code, why = '') => frame(CLOSE, [...inBytes(code, 2), ...utf8(why)]);

/** A frame as a client has to send it. */
export function masked(data) {
  const head = { 126: 4, 127: 10 }[data[1]] ?? 2, mask = [...crypto.getRandomValues(new Uint8Array(4))];
  const out = [data[0], data[1] | 0x80, ...data.slice(2, head), ...mask];
  for (let i = head; i < data.length; i++) out.push(data[i] ^ mask[(i - head) % 4]);
  return out;
}

export class Frames {
  constructor(came, isClient) { Object.assign(this, { came, isClient, message: [], isOpen: false, isOver: false }); }

  add(data) { if (!this.isOver) extend(this.came, data); }

  /** The next thing that is there completely: `text`, or what to `send`, with `over` if that is the last word. */
  next() {
    if (this.isOver) return null;
    let found;
    try { found = this.step(); } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      found = { send: closeFrame(e.status, e.message), over: 'mistake' };
    }
    if (found?.over) Object.assign(this, { isOver: true, came: [], message: [] });
    return found;
  }

  step() {
    const wrong = (why, code = 1002) => bad(why, code);
    for (;;) {
      const { came: all } = this;
      if (all.length < 2) return null;
      const [isLast, code, isMasked] = [Boolean(all[0] & 0x80), all[0] & 15, Boolean(all[1] & 0x80)];
      if (all[0] & 0x70) wrong('no extension was agreed on');
      if (isMasked === this.isClient) wrong(isMasked ? 'a server does not mask what it sends' : 'a client has to mask what it sends');
      const short = all[1] & 0x7f, head = { 126: 4, 127: 10 }[short] ?? 2;
      if (all.length < head) return null;
      const n = head === 2 ? short : numberOf(all.slice(2, head));
      if (code >= CLOSE && (!isLast || n > 125)) wrong('a control frame is short, and comes in one piece');
      if (code === 0 && !this.isOpen) wrong('nothing has begun that could go on');
      if ((code === TEXT || code === BINARY) && this.isOpen) wrong('the last message is not complete');
      if (code === 2) wrong('only text messages are taken here', 1003);
      if (![0, TEXT, CLOSE, PING, PONG].includes(code)) wrong('nobody knows this kind of frame');
      if (code < CLOSE && n > MOST_TEXT - this.message.length) wrong('the message is too long', 1009);
      const from = isMasked ? head + 4 : head;
      if (all.length < from + n) return null;
      const data = all.slice(from, from + n);
      if (isMasked) for (let i = 0; i < n; i++) data[i] ^= all[head + (i % 4)];
      this.came = all.slice(from + n);
      if (code === PING) return { send: frame(PONG, data) };
      if (code === PONG) continue;
      if (code === CLOSE) {
        if (!n) return { send: frame(CLOSE, []), over: 'goodbye' };
        if (n === 1) wrong('a reason to close has two bytes');
        const why = numberOf(data.slice(0, 2));
        if (!((why >= 1000 && why <= 1003) || (why >= 1007 && why <= 1014) || (why >= 3000 && why <= 4999))) wrong('nobody knows this reason to close');
        if (textOf(data.slice(2)) === null) wrong('this is no text in UTF-8', 1007);
        return { send: closeFrame(why), over: 'goodbye' };
      }
      extend(this.message, data);
      this.isOpen = !isLast;
      if (!isLast) continue;
      const text = textOf(this.message) ?? wrong('this is no text in UTF-8', 1007);
      this.message = [];
      return { text };
    }
  }
}

/** Shows that this server read the key, and speaks WebSocket. */
export const accept = (key) => toBase64(new Bytes(sha1(utf8(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`))));

/** Long broken for secrets, but this one only has to be the same on both sides. */
export function sha1(data) {
  let h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const all = [...data, 0x80], turn = (x, n) => (x << n) | (x >>> (32 - n));
  while (all.length % 64 !== 56) all.push(0);
  all.push(...inBytes(data.length * 8, 8));
  for (let at = 0; at < all.length; at += 64) {
    const w = Array.from({ length: 16 }, (_, i) => numberOf(all.slice(at + i * 4, at + i * 4 + 4)) | 0);
    for (let i = 16; i < 80; i++) w[i] = turn(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let [a, b, c, d, e] = h;
    for (let i = 0; i < 80; i++) {
      const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999] : i < 40 ? [b ^ c ^ d, 0x6ed9eba1] : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6];
      [a, b, c, d, e] = [(turn(a, 5) + f + e + k + w[i]) | 0, a, turn(b, 30), c, d];
    }
    h = [a, b, c, d, e].map((x, i) => (h[i] + x) | 0);
  }
  return h.flatMap((x) => inBytes(x >>> 0, 4));
}
