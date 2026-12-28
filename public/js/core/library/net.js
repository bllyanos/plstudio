import { PLError } from '../errors.js';
import { Bytes, NONE, variant } from '../values.js';

/**
 * Connections. The simulator has no network, but a program can reach the servers that it starts itself:
 * every port and connection is a number for something in here, and what is sent comes out on the other side.
 */

const ROOM = 4_000_000; // bytes on their way, about as much as a system keeps. Whoever writes more has to wait
const PIECE = 64 * 1024; // so much is read at once
const some = (x) => (x === null ? NONE : variant('Some', x));
const err = (why) => variant('Err', why);

const netOf = (rt) => (rt.net ??= { lines: [], ports: new Map(), next: 49152 });
const add = (rt, line) => { netOf(rt).lines.push(line); return netOf(rt).lines.length; };
export const lineOf = (rt, number) => netOf(rt).lines[number - 1];

const port = (n) => { if (n < 0 || n > 65535) throw new PLError(`a port goes from 0 to 65535, and this is ${n}`, null); return Number(n); };
function bind(rt, [wanted], loc) {
  const net = netOf(rt);
  let own = port(wanted);
  // Each node is a machine of its own. The ports of the second one are found from 10000 on: 8080 is 18080.
  if (own && rt.nodes) own += 10_000 * Math.max(0, rt.nodes.indexOf(rt.current.node));
  if (net.ports.has(own)) throw new PLError(`cannot listen at port ${own}: address already in use`, loc);
  while (!own || net.ports.has(own)) own = net.next++;
  const line = { port: own, waiting: [], owner: null };
  net.ports.set(own, line);
  return add(rt, line);
}

/** Tells the owner of a connection that something came, if it waits for that. */
function rouse(rt, line) {
  if (!line.waits || !line.owner) return;
  line.waits = false;
  rt.rouse(line.owner);
}
/** From here on it is closed when the running actor ends. */
export function own(rt, line) {
  const { current } = rt;
  line.owner = current;
  (current.ends ??= []).push(() => { if (line.owner === current) close(rt, line); });
}
export function close(rt, line) {
  if (line.closed) return;
  line.closed = true;
  if (line.waiting) {
    netOf(rt).ports.delete(line.port);
    for (const n of line.waiting) close(rt, lineOf(rt, n));
  } else sayEnd(rt, line);
}
/** Nothing more will be sent. */
export function sayEnd(rt, line) { line.other.ended = true; rouse(rt, line.other); }

/** The number of a new connection to a server of this program, or why there is none. */
export function connect(rt, host, to) {
  const name = host.toLowerCase();
  if (!['localhost', '127.0.0.1', '::1'].includes(name)) return { why: name.endsWith('.invalid') ? 'there is no such host' : 'the simulator has no network, and only reaches what this program starts itself' };
  const server = netOf(rt).ports.get(to);
  if (!server) return { why: 'connection refused' };
  const sides = [0, 1].map(() => ({ parts: [], size: 0, ended: false, closed: false, waits: false, owner: null }));
  [sides[0].other, sides[1].other] = [sides[1], sides[0]];
  const from = netOf(rt).next++;
  Object.assign(sides[0], { peer: `127.0.0.1:${to}`, port: from });
  Object.assign(sides[1], { peer: `127.0.0.1:${from}`, port: to });
  const number = add(rt, sides[0]);
  server.waiting.push(add(rt, sides[1]));
  rouse(rt, server);
  return { number };
}
function dial(rt, [host, to]) {
  if (to < 0 || to > 65535) return err(`a port goes from 0 to 65535, and this is ${to}`);
  const { number, why } = connect(rt, host, Number(to));
  if (why) return err(`cannot connect to ${host}:${to}: ${why}`);
  own(rt, lineOf(rt, number));
  return variant('Ok', number);
}

const hasNews = (line) => (line.waiting ? line.waiting.length > 0 : line.size > 0 || line.ended);
/** The actor gets a `Ready` as soon as there is something. */
export const awaitNews = (rt, line) => { line.waits = true; if (hasNews(line)) rouse(rt, line); };

/** What came: bytes, null if there is nothing now, or 'end'. */
export function take(line) {
  if (!line.size) return line.ended ? 'end' : null;
  const [first] = line.parts;
  const piece = first.length > PIECE ? first.splice(0, PIECE) : line.parts.shift();
  line.size -= piece.length;
  return piece;
}
/** Waits until something came, and says whether it was in time. */
export function* news(rt, line, due, loc) {
  yield* rt.wait(() => hasNews(line) || line.closed || due?.done, loc);
  return hasNews(line);
}
/** Sends all of it, and gives what went wrong. */
export function* send(rt, line, data, loc) {
  rt.costs(data.length);
  for (let at = 0; at < data.length;) {
    if (line.closed || line.broken) return 'broken pipe';
    const { other } = line;
    // The first one after the other side went away is lost, and only then this side hears of it.
    if (other.closed) { line.broken = true; return null; }
    const piece = data.slice(at, at + Math.min(PIECE, ROOM - other.size));
    if (piece.length) {
      other.parts.push(piece);
      other.size += piece.length;
      at += piece.length;
      rouse(rt, other);
    } else yield* rt.wait(() => other.size < ROOM || other.closed || line.closed, loc);
  }
  return null;
}

/** Ends the actor of a connection. What it started for that ends too, after its last message, unless it watches. */
export function leave(rt, owner, reason = 'normal') {
  const me = rt.current, task = rt.find(owner, null);
  if (task && !task.done && task.ref?.starter === me && !me.watchers.some((w) => w.watcher === task)) task.mailbox.push({ stops: true });
  return rt.leave(reason);
}
/** Makes sure that an actor which was started for a connection hears about its end, if it can. */
function tellEnd(rt, [owner]) {
  const me = rt.current, task = rt.find(owner, null);
  if (task?.ref?.starter !== me || !task.ref.actor.node.handlers?.some((h) => h.name === 'Down')) return;
  if (!me.watchers.some((w) => w.watcher === task)) me.watchers.push({ watcher: task, who: me.ref, loc: null });
}
/** Like `monitor`, but the news come at once if the other one is gone already. */
function watch(rt, [owner]) {
  const me = rt.current, task = rt.find(owner, null), who = task?.ref ?? owner;
  if (task && !task.done) task.watchers.push({ watcher: me, who, loc: null });
  else me.mailbox.push({ value: variant('Down', who, 'it has ended already'), asked: null, loc: null });
}
const withReceipt = (rt) => { rt.current.receipt = true; };
const opener = (rt) => rt.current.ref ?? rt.current;

function* pull(rt, line, limit, loc) {
  const due = limit === null ? null : rt.timer(Number(limit));
  while (!line.size) {
    if (line.ended) return variant('Ok', NONE);
    if (!(yield* news(rt, line, due, loc))) return err(`nothing came for ${limit} ms`);
  }
  rt.cancel(due);
  return variant('Ok', some(new Bytes(take(line))));
}

const MOST_LINE = 65_536;
/** A whole line without its end. What comes after it stays for the next one. */
function* pullLine(rt, line, limit, loc) {
  const due = rt.timer(Number(limit));
  for (;;) {
    const all = line.parts.flat(), end = all.indexOf(10);
    line.parts = all.length ? [all] : [];
    if (end !== -1) {
      rt.cancel(due);
      const own = all.splice(0, end + 1).slice(0, -1);
      if (own.at(-1) === 13) own.pop();
      line.size -= end + 1;
      if (!all.length) line.parts = [];
      try { return variant('Ok', some(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(new Uint8Array(own)))); } catch { return err('this line is no text in UTF-8'); }
    }
    if (all.length > MOST_LINE) return err(`a line is longer than ${MOST_LINE} bytes`);
    if (line.ended) return all.length ? err('the connection ended in the middle of a line') : variant('Ok', NONE);
    const size = line.size;
    yield* rt.wait(() => line.size > size || line.ended || line.closed || due.done, loc);
    if (line.size === size && !line.ended) return err(`no line came for ${limit} ms`);
  }
}
/** The simulator is one machine, and all its addresses are the same. */
function bindAt(rt, [address, port], loc) {
  if (!/^[\d.]+$|:/.test(address)) throw new PLError(`cannot listen at ${address}: this is no address of this machine`, loc);
  return bind(rt, [port], loc);
}
const noUnix = (rt, args, loc) => { throw new PLError('the simulator has no Unix sockets: use a port', loc); };

const noPapers = (rt, args, loc) => { throw new PLError('the simulator has no secure connections, so nobody can show a certificate here', loc); };

/** Nobody comes from outside to the simulator, so it only looks whether the limits make sense. */
const limitConnections = (rt, [all, each], loc) => {
  const least = all < each ? all : each;
  if (least < 1) throw new PLError(`a limit of ${least} connections lets nobody in`, loc);
};

/** What `tcp` and `http` ask for alike. */
export const both = {
  show: noPapers, limit_connections: limitConnections,
  with_receipt: withReceipt, tell_end: tellEnd, leave: (rt, [owner]) => leave(rt, owner), opener, bind, port_of: (rt, [n]) => lineOf(rt, n).port, peer: (rt, [n]) => lineOf(rt, n).peer,
  accept: (rt, [n]) => some(lineOf(rt, n).waiting.shift() ?? null), own: (rt, [n]) => own(rt, lineOf(rt, n)), await: (rt, [n]) => awaitNews(rt, lineOf(rt, n)), let_go: (rt, [n]) => close(rt, lineOf(rt, n)) };

export const TCP = {
  ...Object.fromEntries(Object.entries(both).map(([name, fn]) => [`tcp.${name}`, fn])),
  'tcp.dial': dial,
  'tcp.welcome': () => undefined,
  'tcp.say_end': (rt, [n]) => sayEnd(rt, lineOf(rt, n)),
  'tcp.read': (rt, [n, owner]) => { const piece = take(lineOf(rt, n)); return piece === 'end' ? leave(rt, owner) : some(piece && new Bytes(piece)); },
  *'tcp.write'(rt, [n, data, owner], loc) { const why = yield* send(rt, lineOf(rt, n), data.data, loc); if (why) leave(rt, owner, why); },
  'tcp.pull_forever': (rt, [n], loc) => pull(rt, lineOf(rt, n), null, loc),
  'tcp.pull': (rt, [n, limit], loc) => pull(rt, lineOf(rt, n), limit, loc),
  *'tcp.push'(rt, [n, data], loc) { const why = yield* send(rt, lineOf(rt, n), data.data, loc); return why ? err(why) : rt.outcome(null, undefined, loc); },
  'tcp.pull_line': (rt, [n, limit], loc) => pullLine(rt, lineOf(rt, n), limit, loc),
  'tcp.leave_because': (rt, [owner, reason]) => leave(rt, owner, reason),
  'tcp.watch': watch,
  'tcp.bind_at': bindAt,
  'tcp.bind_unix': noUnix,
  'tcp.dial_unix': (rt, [path]) => err(`cannot connect to ${path}: the simulator has no Unix sockets`),
  'tcp.is_quiet': (rt, [n]) => !hasNews(lineOf(rt, n)),
  'tcp.secure': (rt, [n, host]) => { lineOf(rt, n).broken = true; return err(`no secure connection to ${host}: the simulator has none`); },
};
