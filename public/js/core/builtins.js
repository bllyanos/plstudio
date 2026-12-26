import { callsRegistries, constructStyle, hasChars, sizedTypes } from './lexer.js';
import { leadsTo } from './nodes.js';
import { PLError } from './errors.js';
import { canonicalName } from './naming.js';
import { applies, hasServices, opensActors, readsTypes, saysVoid } from './schema.js';
import { SOURCES } from './library/sources.js';
import { Bytes, Char, Decimal, Float, INFINITY, characters, deepCopy, dict, equal, errorValue, float, format, inspect, isInt, isNumeric, isWhole, keyOf, nothingWrong, parseDecimal, plainNumber, setOf, struct, toDecimal, tuple, typeName, variant } from './values.js';
import { fromBase64, toBase64, writeJson } from './formats.js';

/**
 * The standard library every generated language shares. Keys are canonical names
 * (letters only), so forEach / for_each / for-each all resolve here. Functions take
 * (interpreter, args, loc) and may be generators when they call back into user code.
 *
 * `t` is the signature as [parameters, result]. Lowercase names stand for any type, and
 * null for a type the language cannot write down. The checker and the exported
 * specification both read it. The arguments of a function that is `alike` are one type of number.
 * `about` says what a function does, in the words of the export.
 */
const need = (ok, message, loc) => { if (!ok) throw new PLError(message, loc); };
const listArg = (v, name, loc) => { need(Array.isArray(v), `${name} works on lists, not ${typeName(v)}`, loc); return v; };
const mapArg = (v, name, loc) => { need(v?.k === 'map', `${name} works on maps, not ${typeName(v)}`, loc); return v; };
const textArg = (v, name, loc) => { need(typeof v === 'string', `${name} works on text, not ${typeName(v)}`, loc); return v; };
const setArg = (v, name, loc) => { need(v?.k === 'set', `${name} works on sets, not ${typeName(v)}`, loc); return v; };
const numArg = (v, name, loc) => { need(isNumeric(v) || v instanceof Decimal, `${name} works on numbers, not ${typeName(v)}`, loc); return v; };
const fileArg = (v, loc) => { need(v?.k === 'file', `this needs an open file, not ${typeName(v)}`, loc); need(!v.closed, `${v.path} is already closed`, loc); return v; };
const isVariant = (v, name) => v?.k === 'variant' && v.name === name;
const isFull = (v) => isVariant(v, 'Some') || isVariant(v, 'Ok');
const fail = (v, loc) => { throw new PLError(`called unwrap on ${format(v, 'null', true)}`, loc); };
/** Any number as a JS number, which may lose digits. */
const near = (v) => (v instanceof Decimal ? Number(format(v)) : Number(plainNumber(v)));
/** A whole number made from a decimal one. */
const whole = (rt, x, loc) => { need(Number.isFinite(x), `${format(float(x))} has no whole number`, loc); return rt.fit(BigInt(Math.trunc(x)), loc); };

/** Why a file cannot be read, if it cannot. */
const missing = (rt, path, name, loc) => (rt.disk.has(textArg(path, name, loc)) ? null : `there is no file ${path}`);

const MODULES_ONLY = { only: ['stdlibNames', 'modules'] };
/** Ends a program from inside, with the number it leaves behind. */
export class ProgramEnd { constructor(code) { this.code = code; } }
/** One function of `log`: a message that is always the same, and values with names. There is no clock here, so no time either. */
const logs = (name, about) => ({
  group: 'System', name: `log${name[0].toUpperCase()}${name.slice(1)}`, about, ...MODULES_ONLY, min: 1, max: 2, t: [[STRING, A], UNIT], fn: (rt, [message, values], loc) => {
    textArg(message, `log.${name}`, loc);
    if (name === 'debug') return;
    const all = values === undefined ? [] : values?.k === 'map' ? [...values.entries.values()].map(([k, v]) => [format(k), v]) : values?.k === 'struct' ? [...values.fields] : [['value', values]];
    const shown = (v) => (typeof v === 'string' && /^[^\s"=]+$/.test(v) ? v : writeJson(rt, v, loc));
    rt.print([name.padEnd(5), message.replace(/\n/g, '\\n'), ...all.map(([k, v]) => `${k}=${shown(v)}`)].join(' '));
  },
});
const putFile = (rt, path, text, loc) => { rt.disk.set(textArg(path, 'files.write', loc), text); return rt.outcome(null, undefined, loc); };
const dateOf = (ms, name, loc) => { const d = new Date(Number(plainNumber(numArg(ms, name, loc)))); need(!Number.isNaN(d.getTime()), 'this moment is too far away', loc); return d; };
/** The moment in a text, or null. Without a zone it is UTC, and there is no 30th of February. */
const momentOf = (text) => {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:[.,](\d+))?)?(Z|[+-]\d\d(?::?\d\d)?)?)?$/i.exec(text);
  if (!m) return null;
  const [year, month, day, h = 0, min = 0, s = 0] = m.slice(1, 7).map((x) => (x === undefined ? undefined : Number(x)));
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day || h > 23 || min > 59 || s > 59) return null;
  const zone = /^([+-])(\d\d):?(\d\d)?$/.exec(m[8] ?? '');
  const off = zone ? (zone[1] === '-' ? -1 : 1) * (Number(zone[2]) * 60 + Number(zone[3] ?? 0)) : 0;
  return d.setUTCHours(h, min, s, Number((m[7] ?? '').slice(0, 3).padEnd(3, '0'))) - off * 60000;
};
/** 128 bits by chance. */
const chance = () => crypto.getRandomValues(new BigUint64Array(2)).reduce((all, part) => (all << 64n) + part, 0n);

/** Deterministic fake latency so runs are reproducible. */
const latencyOf = (url) => 12 + ([...url].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 40);

/** Where a page that cannot be fetched is an ordinary value, and nobody has to await it first. */
const failsToFetch = (cfg) => cfg.errors === 'result' && cfg.concurrency === 'actors';

const response = (url, cfg) => {
  const body = url.startsWith('/api/') ? 'healthy' : 'not found';
  return struct('Response', [['status', url.startsWith('/api/') ? 200 : 404], ['url', url], ['body', cfg.bytesType === 'own' ? encoded(body) : body]]);
};
const encoded = (text) => new Bytes([...new TextEncoder().encode(text)]);
/** The text in some bytes, or null if they are none in UTF-8. */
const decoded = (data) => { try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(new Uint8Array(data)); } catch { return null; } };

const T = (name, ...args) => ({ name, args });
const [A, B, K, V] = ['a', 'b', 'k', 'v'].map((n) => T(n));
const INT = T('Int'), FLOAT = T('Float'), STRING = T('String'), BOOL = T('Bool'), UNIT = T('Unit'), FILE = T('File');
const DECIMAL = T('Decimal'), CHAR = T('Char'), BYTES = T('Bytes');
const List = (t) => T('List', t), Group = T('Set', A), Dict = T('Map', K, V), Fn = (...types) => T('Function', ...types);
const Maybe = (t) => ({ maybe: t }), Fallible = (t) => ({ fallible: t });

/** What a text is made of. */
/** What bytes are counted in: U8 where the language has it. */
export const byteType = (cfg) => (sizedTypes(cfg).includes('U8') ? T('U8') : INT);
export const characterType = (cfg) => (cfg.textUnit === 'byte' ? byteType(cfg) : hasChars(cfg) ? CHAR : STRING);
export const bytesOf = (cfg) => (cfg.bytesType === 'own' ? BYTES : List(byteType(cfg)));
/** Every type of number that toFloat and toInt take. */
const NUMBERS = (cfg) => ['Int', 'Float', ...sizedTypes(cfg), ...(cfg.decimals === 'builtin' ? ['Decimal'] : [])];
/** Halves go up, as they do for Float. */
const roundHalf = ({ n, scale }) => { const unit = 10n ** BigInt(scale); const x = n * 2n + unit; return x / (unit * 2n) - (x < 0n && x % (unit * 2n) !== 0n ? 1n : 0n); };

/** A function that only languages with a type for bytes have. */
const ofBytes = (name, about, takes, gives, fn) => {
  const t = (cfg) => [typeof takes === 'function' ? takes(cfg) : takes, typeof gives === 'function' ? gives(cfg) : gives];
  const count = t({}).at(0).length;
  const wanted = { Bytes: (v) => v instanceof Bytes, String: (v) => typeof v === 'string', Int: isInt, List: Array.isArray };
  return {
    group: 'Bytes', name, about, only: ['bytesType', 'own'], min: count, max: count, t,
    fn: (rt, args, loc) => {
      t(rt.cfg)[0].forEach((type, i) => need(wanted[type.name](args[i]), `${name} needs ${type.name}, not ${typeName(args[i])}`, loc));
      return fn(rt, args[0], args[1], args[2], loc);
    },
  };
};

/** A function that works on a table which many actors have. */
const ofTables = (name, about, takes, gives, fn) => ({
  group: 'Tasks', name, about, only: ['sharedTables', 'module'], min: takes.length, max: takes.length, t: [takes, gives],
  fn: (rt, args, loc) => {
    if (takes.length) need(args[0]?.k === 'table', `this works on tables, not ${typeName(args[0])}`, loc);
    if (takes[0]?.name === 'Table') need(!args[0].looks, 'a View can only be read', loc);
    return fn(rt, args, loc);
  },
});

export const BUILTINS = {
  // ---- output and conversion
  print: { group: 'Basics', name: 'print', about: 'Writes its arguments on one line, with spaces between them', min: 0, t: [[A], UNIT], many: true, fn: (rt, args) => rt.print(args.map((a) => format(a, rt.nil)).join(' ')) },
  inspect: { group: 'Basics', name: 'inspect', about: 'Writes a value as it is made, maybe after a label, and gives it back', min: 1, max: 2, t: [[A, STRING], A], shown: () => [[A], A], fn: (rt, [v, label]) => {
    const start = label === undefined ? '' : `${label}: `;
    rt.print(start + inspect(v, { nil: rt.nil, braces: constructStyle(rt.cfg) === 'braces' }, [...start].length));
    return v;
  } },
  str: { group: 'Basics', name: 'str', about: 'Any value as text', min: 1, max: 1, t: [[A], STRING], fn: (rt, [v]) => format(v, rt.nil) },
  tostring: { min: 1, max: 1, t: [[A], STRING], fn: (rt, [v]) => format(v, rt.nil) },
  typeof: { min: 1, max: 1, t: [[A], STRING], fn: (rt, [v]) => typeName(v) },
  assert: { group: 'Basics', name: 'assert', about: 'Crashes if it is false', min: 1, max: 1, t: [[BOOL], UNIT], fn: (rt, [v], loc) => need(rt.bool(v, loc), 'assertion failed', loc) },
  assertequal: { group: 'Basics', name: 'assertEqual', about: 'Crashes if the values differ', min: 2, max: 2, t: [[A, A], UNIT], fn: (rt, [got, want], loc) => need(equal(got, want, rt.how), `expected ${format(want, rt.nil, true)}, got ${format(got, rt.nil, true)}`, loc) },
  panic: { group: 'Basics', name: 'panic', about: 'Crashes with a message', min: 1, max: 1, t: [[A], null], fn: (rt, [v], loc) => { throw new PLError(format(v, rt.nil), loc); } },

  // ---- numbers
  div: { group: 'Numbers', name: 'div', alike: true, about: 'Divides and drops the rest', min: 2, max: 2, only: ['division', 'float'], t: [[INT, INT], INT], fn: (rt, [a, b], loc) => {
    need(isWhole(a) && isWhole(b), 'div needs two whole numbers', loc);
    need(typeName(a) === typeName(b), rt.mixes(a, b), loc);
    need(Number(plainNumber(b)) !== 0, 'division by zero', loc);
    return isInt(a) ? rt.whole('/', a, b, loc) : rt.sized(a.type, rt.exact('/', BigInt(a.v), BigInt(b.v)), loc);
  } },
  tofloat: { group: 'Numbers', name: 'toFloat', about: 'The same number with a decimal point', min: 1, max: 1, t: [[INT], FLOAT], from: NUMBERS, fn: (rt, [n], loc) => float(near(numArg(n, 'toFloat', loc))) },
  toint: { group: 'Numbers', name: 'toInt', about: 'Drops everything after the decimal point', min: 1, max: 1, t: [[FLOAT], INT], from: (cfg) => [...NUMBERS(cfg), ...(hasChars(cfg) ? ['Char'] : [])], fn: (rt, [x], loc) => (x instanceof Char ? x.v.codePointAt(0) : numArg(x, 'toInt', loc) instanceof Decimal ? rt.fit(x.n / 10n ** BigInt(x.scale), loc) : isWhole(x) ? plainNumber(x) : whole(rt, x.v, loc)) },
  round: { group: 'Numbers', name: 'round', about: 'The nearest whole number', min: 1, max: 1, t: [[FLOAT], INT], from: (cfg) => (cfg.decimals === 'builtin' ? ['Decimal'] : []), fn: (rt, [x], loc) => (isInt(numArg(x, 'round', loc)) ? x : x instanceof Decimal ? rt.fit(BigInt(x.scale ? roundHalf(x) : x.n), loc) : whole(rt, Math.round(x.v), loc)) },
  sqrt: { group: 'Numbers', name: 'sqrt', about: 'The square root', min: 1, max: 1, t: [[FLOAT], FLOAT], fn: (rt, [x], loc) => float(Math.sqrt(near(numArg(x, 'sqrt', loc)))) },
  parseint: { group: 'Numbers', name: 'parseInt', about: 'The number a text spells, if it does', min: 1, max: 1, t: [[STRING], Maybe(INT)], fn: (rt, [s], loc) => { const ok = /^[+-]?\d+$/.test(textArg(s, 'parseInt', loc).trim()); return rt.optional(ok, ok ? rt.fit(BigInt(s.trim()), loc) : null); } },
  abs: { group: 'Numbers', name: 'abs', about: 'A number without its sign', min: 1, max: 1, t: [[A], A], of: 'Num', fn: (rt, [n], loc) => (numArg(n, 'abs', loc) instanceof Float ? float(Math.abs(n.v)) : n instanceof Decimal ? new Decimal(n.n < 0n ? -n.n : n.n, n.scale) : plainNumber(n) >= 0 ? n : isInt(n) ? rt.whole('-', 0, n, loc) : rt.sized(n.type, -BigInt(n.v), loc)) },
  min: { group: 'Numbers', name: 'min', alike: true, about: 'The smaller of two values', min: 2, max: 2, t: [[A, A], A], of: 'Ord', fn: (rt, [a, b], loc) => (rt.compare(a, b, loc) <= 0 ? a : b) },
  max: { group: 'Numbers', name: 'max', alike: true, about: 'The larger of two values', min: 2, max: 2, t: [[A, A], A], of: 'Ord', fn: (rt, [a, b], loc) => (rt.compare(a, b, loc) >= 0 ? a : b) },
  range: {
    group: 'Lists', name: 'range', about: 'Whole numbers from the first up to, but without, the second', only: ['rangeSyntax', 'call'], min: 1, max: 2, t: [[INT, INT], List(INT)], fn: (rt, args, loc) => {
      const [from, to] = args.length === 1 ? [0, args[0]] : args;
      need(Number.isInteger(from) && Number.isInteger(to), 'range needs whole numbers', loc);
      need(to - from <= 1_000_000, 'range is limited to 1,000,000 items here', loc);
      return Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);
    },
  },

  // ---- lists
  length: { group: 'Lists', name: 'length', about: 'How many items there are. Also counts entries and characters', shown: () => [[List(A)], INT], min: 1, max: 1, t: [[A], INT], fn: (rt, [v], loc) => {
    need(Array.isArray(v) || typeof v === 'string' || ['map', 'set', 'bytes'].includes(v?.k), `${typeName(v)} has no length`, loc);
    return typeof v === 'string' ? characters(v, rt.cfg).length : v.entries?.size ?? v.data?.length ?? v.length;
  } },
  len: { min: 1, max: 1, t: [[A], INT], fn: (rt, args, loc) => BUILTINS.length.fn(rt, args, loc) },
  isempty: { group: 'Lists', name: 'isEmpty', about: 'Whether there are no items, entries or characters', shown: () => [[List(A)], BOOL], min: 1, max: 1, t: [[A], BOOL], fn: (rt, args, loc) => BUILTINS.length.fn(rt, args, loc) === 0 },
  enumerate: { min: 1, max: 1, group: 'Lists', name: 'enumerate', about: 'Pairs of a position and an item', t: [[List(A)], List(T('Tuple', INT, A))], fn: (rt, [xs], loc) => listArg(xs, 'enumerate', loc).map((x, i) => tuple([i, x])) },
  map: { group: 'Lists', name: 'map', about: 'Applies a function to every item', min: 2, max: 2, t: [[List(A), Fn(A, B)], List(B)], fn: function* (rt, [xs, f], loc) { const out = []; for (const x of listArg(xs, 'map', loc)) out.push(yield* rt.call(f, [x], loc)); return out; } },
  filter: { group: 'Lists', name: 'filter', about: 'Keeps the items for which the function is true', min: 2, max: 2, t: [[List(A), Fn(A, BOOL)], List(A)], fn: function* (rt, [xs, f], loc) { const out = []; for (const x of listArg(xs, 'filter', loc)) if (rt.bool(yield* rt.call(f, [x], loc), loc)) out.push(x); return out; } },
  reduce: { group: 'Lists', name: 'reduce', about: 'Combines all items into one value, starting with the second argument', min: 3, max: 3, t: [[List(A), B, Fn(B, A, B)], B], fn: function* (rt, [xs, init, f], loc) { let acc = init; for (const x of listArg(xs, 'reduce', loc)) acc = yield* rt.call(f, [acc, x], loc); return acc; } },
  foreach: { group: 'Lists', name: 'forEach', about: 'Calls a function for every item', min: 2, max: 2, t: [[List(A), Fn(A, null)], UNIT], fn: function* (rt, [xs, f], loc) { for (const x of listArg(xs, 'forEach', loc)) yield* rt.call(f, [x], loc); } },
  sum: { group: 'Lists', name: 'sum', about: 'All items added up', min: 1, max: 1, t: [[List(A)], A], of: 'Num', fn: (rt, [xs], loc) => listArg(xs, 'sum', loc).reduce((a, b) => (a === null ? b : rt.arithmetic('+', a, b, loc)), null) ?? 0 },
  sort: { group: 'Lists', name: 'sort', about: 'From small to large. Equal items keep their order', min: 1, max: 1, t: [[List(A)], List(A)], of: 'Ord', fn: (rt, [xs], loc) => [...listArg(xs, 'sort', loc)].sort((a, b) => rt.compare(a, b, loc)) },
  sortby: { group: 'Lists', name: 'sortBy', about: 'Sorts by what the function returns for each item', min: 2, max: 2, t: [[List(A), Fn(A, B)], List(A)], fn: function* (rt, [xs, f], loc) { const keyed = []; for (const x of listArg(xs, 'sortBy', loc)) keyed.push([yield* rt.call(f, [x], loc), x]); return keyed.sort((a, b) => rt.compare(a[0], b[0], loc)).map(([, x]) => x); } },
  reverse: { group: 'Lists', name: 'reverse', about: 'The other way round', min: 1, max: 1, t: [[List(A)], List(A)], fn: (rt, [xs], loc) => [...listArg(xs, 'reverse', loc)].reverse() },
  append: { group: 'Lists', name: 'append', about: 'A new list with one more item', min: 2, max: 2, t: [[List(A), A], List(A)], fn: (rt, [xs, x], loc) => [...listArg(xs, 'append', loc), rt.own(x)] },
  contains: { group: 'Lists', name: 'contains', about: 'Whether an item is in a list. Also finds a text in a text', shown: () => [[List(A), A], BOOL], min: 2, max: 2, t: [[A, B], BOOL], fn: (rt, [xs, x], loc) => { need(Array.isArray(xs) || typeof xs === 'string' || xs?.k === 'set', `cannot search in ${typeName(xs)}`, loc); return Array.isArray(xs) ? xs.some((y) => equal(x, y, rt.how)) : xs.k === 'set' ? xs.entries.has(keyOf(x, rt.how)) : xs.includes(x instanceof Char ? x.v : textArg(x, 'contains', loc)); } },

  // ---- maps
  dict: { group: 'Maps', name: 'dict', about: 'A map made from a list of pairs', min: 0, max: 1, t: [[List(T('Tuple', K, V))], Dict], fn: (rt, [pairs = []], loc) => dict(listArg(pairs, 'dict', loc).map((p) => { need(p?.k === 'tuple' && p.items.length === 2, `dict needs pairs of a key and a value, not ${typeName(p)}`, loc); return p.items; }), rt.how) },
  get: { group: 'Maps', name: 'get', about: 'The value at a key, if there is one. Works on lists with a position', shown: () => [[Dict, K], Maybe(V)], min: 2, max: 2, t: [[A, B], Maybe(V)], fn: (rt, [xs, key], loc) => { const { found, value } = rt.element(xs, key, loc); return rt.optional(found, value); } },
  put: { group: 'Maps', name: 'put', about: 'A new map with one entry added or replaced', min: 3, max: 3, t: [[Dict, K, V], Dict], fn: (rt, [m, key, value], loc) => ({ ...mapArg(m, 'put', loc), entries: new Map(m.entries).set(keyOf(key, rt.how), [key, rt.own(value)]) }) },
  remove: { group: 'Maps', name: 'remove', about: (cfg) => `A new map without this key${cfg.sets === 'builtin' ? '. Also takes a value out of a set' : ''}`, shown: () => [[Dict, K], Dict], min: 2, max: 2, t: [[Dict, K], Dict], fn: (rt, [m, key], loc) => { need(m?.k === 'map' || m?.k === 'set', `remove works on maps${rt.cfg.sets === 'builtin' ? ' and sets' : ''}, not ${typeName(m)}`, loc); const entries = new Map(m.entries); entries.delete(keyOf(key, rt.how)); return { ...m, entries }; } },
  haskey: { group: 'Maps', name: 'hasKey', about: 'Whether the key is there', min: 2, max: 2, t: [[Dict, K], BOOL], fn: (rt, [m, key], loc) => mapArg(m, 'hasKey', loc).entries.has(keyOf(key, rt.how)) },
  keys: { group: 'Maps', name: 'keys', about: 'All keys, in the order they were added', min: 1, max: 1, t: [[Dict], List(K)], fn: (rt, [m], loc) => [...mapArg(m, 'keys', loc).entries.values()].map(([key]) => key) },
  values: { group: 'Maps', name: 'values', about: 'All values, in the same order', min: 1, max: 1, t: [[Dict], List(V)], fn: (rt, [m], loc) => [...mapArg(m, 'values', loc).entries.values()].map(([, v]) => v) },

  // ---- sets
  set: { group: 'Sets', name: 'set', about: 'A set with every item of a list once', only: ['sets', 'builtin'], min: 0, max: 1, t: [[List(A)], Group], fn: (rt, [xs = []], loc) => setOf(listArg(xs, 'set', loc).map((x) => rt.own(x)), rt.how) },
  add: { group: 'Sets', name: 'add', about: 'A new set with this value in it', only: ['sets', 'builtin'], min: 2, max: 2, t: [[Group, A], Group], fn: (rt, [s, x], loc) => setOf([...setArg(s, 'add', loc).entries.values(), rt.own(x)], rt.how) },
  union: { group: 'Sets', name: 'union', about: 'What is in one of two sets or in both', only: ['sets', 'builtin'], min: 2, max: 2, t: [[Group, Group], Group], fn: (rt, [a, b], loc) => setOf([...setArg(a, 'union', loc).entries.values(), ...setArg(b, 'union', loc).entries.values()], rt.how) },
  intersection: { group: 'Sets', name: 'intersection', about: 'What is in both sets', only: ['sets', 'builtin'], min: 2, max: 2, t: [[Group, Group], Group], fn: (rt, [a, b], loc) => { setArg(b, 'intersection', loc); return { k: 'set', entries: new Map([...setArg(a, 'intersection', loc).entries].filter(([key]) => b.entries.has(key))) }; } },
  difference: { group: 'Sets', name: 'difference', about: 'What is in the first set and not in the second', only: ['sets', 'builtin'], min: 2, max: 2, t: [[Group, Group], Group], fn: (rt, [a, b], loc) => { setArg(b, 'difference', loc); return { k: 'set', entries: new Map([...setArg(a, 'difference', loc).entries].filter(([key]) => !b.entries.has(key))) }; } },
  items: { group: 'Sets', name: 'items', about: 'All values of a set as a list, in the order they were added', only: ['sets', 'builtin'], min: 1, max: 1, t: [[Group], List(A)], fn: (rt, [s], loc) => [...setArg(s, 'items', loc).entries.values()] },

  // ---- text
  join: { group: 'Text', name: 'join', about: 'One text from a list, with a separator', min: 2, max: 2, t: [[List(A), STRING], STRING], fn: (rt, [xs, sep], loc) => listArg(xs, 'join', loc).map((x) => format(x, rt.nil)).join(textArg(sep, 'join', loc)) },
  split: { group: 'Text', name: 'split', about: 'Cuts a text at every separator', min: 2, max: 2, t: [[STRING, STRING], List(STRING)], fn: (rt, [s, sep], loc) => { need(typeof s === 'string' && typeof sep === 'string', 'split needs two strings', loc); return s.split(sep); } },
  trim: { group: 'Text', name: 'trim', about: 'Without spaces at both ends', min: 1, max: 1, t: [[STRING], STRING], fn: (rt, [s], loc) => textArg(s, 'trim', loc).trim() },
  replace: { group: 'Text', name: 'replace', about: 'Replaces every occurrence', min: 3, max: 3, t: [[STRING, STRING, STRING], STRING], fn: (rt, [s, from, to], loc) => textArg(s, 'replace', loc).replaceAll(textArg(from, 'replace', loc), () => textArg(to, 'replace', loc)) },
  startswith: { group: 'Text', name: 'startsWith', about: 'Whether a text begins with another', min: 2, max: 2, t: [[STRING, STRING], BOOL], fn: (rt, [s, start], loc) => textArg(s, 'startsWith', loc).startsWith(textArg(start, 'startsWith', loc)) },
  upper: { group: 'Text', name: 'upper', about: 'In capital letters', min: 1, max: 1, t: [[STRING], STRING], fn: (rt, [s], loc) => textArg(s, 'upper', loc).toUpperCase() },
  lower: { group: 'Text', name: 'lower', about: 'In small letters', min: 1, max: 1, t: [[STRING], STRING], fn: (rt, [s], loc) => textArg(s, 'lower', loc).toLowerCase() },

  chars: { group: 'Text', name: 'chars', about: (cfg) => `The ${cfg.textUnit === 'byte' ? 'bytes' : 'characters'} of a text as a list`, min: 1, max: 1, t: (cfg) => [[STRING], List(characterType(cfg))], fn: (rt, [s], loc) => rt.characters(textArg(s, 'chars', loc)) },
  char: { group: 'Text', name: 'char', about: 'The character with this code point', only: ['charType', 'char'], min: 1, max: 1, t: [[INT], CHAR], fn: (rt, [n], loc) => { need(isInt(n) && n >= 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff), `there is no character ${format(n)}`, loc); return new Char(String.fromCodePoint(Number(n))); } },
  bytes: { group: 'Bytes', name: 'bytes', about: 'The bytes of a text in UTF-8', min: 1, max: 1, t: (cfg) => [[STRING], bytesOf(cfg)], fn: (rt, [s], loc) => { const data = [...new TextEncoder().encode(textArg(s, 'bytes', loc))]; return rt.cfg.bytesType === 'own' ? new Bytes(data) : rt.octets(data); } },
  frombytes: {
    group: 'Bytes', name: 'fromBytes', about: (cfg) => `The text in some bytes. ${cfg.bytesType === 'own' ? 'Fails' : 'Crashes'} if they are no text`, min: 1, max: 1, t: (cfg) => [[bytesOf(cfg)], cfg.bytesType === 'own' ? Fallible(STRING) : STRING], fn: (rt, [b], loc) => {
      const data = b instanceof Bytes ? b.data : listArg(b, 'fromBytes', loc);
      need(data.every((n) => isWhole(n) && plainNumber(n) >= 0 && plainNumber(n) <= 255), 'a byte is a number from 0 to 255', loc);
      const text = decoded(data.map((n) => Number(plainNumber(n))));
      const problem = text === null ? 'these bytes are no text in UTF-8' : null;
      if (rt.cfg.bytesType === 'own') return rt.outcome(problem, text, loc);
      need(!problem, problem, loc);
      return text;
    },
  },
  byteat: ofBytes('byteAt', 'The byte at a position, from 0 to 255, if there is one', [BYTES, INT], Maybe(INT), (rt, b, i) => { const at = Number(plainNumber(i)); return rt.optional(at >= 0 && at < b.data.length, b.data[at]); }),
  bytesslice: ofBytes('bytesSlice', 'The bytes from one position up to, but without, another. Positions outside count as the ends', [BYTES, INT, INT], BYTES, (rt, b, from, to) => {
    const [i, j] = [from, to].map((n) => Math.max(0, Math.min(b.data.length, Number(plainNumber(n)))));
    return new Bytes(b.data.slice(i, Math.max(i, j)));
  }),
  bytesfind: ofBytes('bytesFind', 'Where some bytes are in others for the first time', [BYTES, BYTES], Maybe(INT), (rt, b, part) => {
    const at = [...b.data, null].findIndex((_, i) => i + part.data.length <= b.data.length && part.data.every((n, k) => n === b.data[i + k]));
    return rt.optional(at >= 0, at);
  }),
  bytesstartwith: ofBytes('bytesStartWith', 'Whether bytes begin with others', [BYTES, BYTES], BOOL, (rt, b, start) => start.data.length <= b.data.length && start.data.every((n, i) => n === b.data[i])),
  joinbytes: ofBytes('joinBytes', 'All of them in a row', [List(BYTES)], BYTES, (rt, all) => new Bytes(all.flatMap((b) => b.data))),
  bytesfromlist: ofBytes('bytesFromList', 'Bytes from numbers', (cfg) => [List(byteType(cfg))], BYTES, (rt, all, _, __, loc) => {
    const data = all.map((n) => Number(plainNumber(n)));
    need(data.every((n) => Number.isInteger(n) && n >= 0 && n <= 255), 'a byte is a number from 0 to 255', loc);
    return new Bytes(data);
  }),
  bytestolist: ofBytes('bytesToList', 'Bytes as numbers', [BYTES], (cfg) => List(byteType(cfg)), (rt, b) => rt.octets(b.data)),
  tobase64: ofBytes('toBase64', 'Bytes as letters and digits, four for three bytes', [BYTES], STRING, (rt, b) => toBase64(b)),
  frombase64: ofBytes('fromBase64', 'The bytes in such a text', [STRING], Fallible(BYTES), (rt, s, _, __, loc) => {
    const data = fromBase64(s);
    return rt.outcome(data ? null : 'this is no Base64', data, loc);
  }),
  tohex: ofBytes('toHex', 'Bytes as two digits each, from 0 to f', [BYTES], STRING, (rt, b) => b.data.map((n) => n.toString(16).padStart(2, '0')).join('')),
  fromhex: ofBytes('fromHex', 'The bytes of such digits', [STRING], Fallible(BYTES), (rt, s, _, __, loc) => {
    const fits = /^([\da-f]{2})*$/i.test(s);
    return rt.outcome(fits ? null : 'bytes have two digits each, from 0 to f', fits && new Bytes((s.match(/../g) ?? []).map((x) => parseInt(x, 16))), loc);
  }),

  // ---- absence and errors
  some: { min: 1, max: 1, fn: (rt, [v]) => variant('Some', v) },
  ok: { min: (cfg) => (saysVoid(cfg) ? 0 : 1), max: 1, fn: (rt, args) => (args.length && !(args[0] === undefined && saysVoid(rt.cfg)) ? variant('Ok', args[0]) : nothingWrong()) },
  err: { min: 1, max: 1, fn: (rt, [v]) => variant('Err', v) },
  error: { min: 1, max: 1, t: [[A], T('Error')], fn: (rt, [v]) => errorValue(v) },
  issome: { group: 'Absence and errors', name: 'isSome', about: 'Whether there is a value', wants: 'Option', min: 1, max: 1, t: [[T('Option', A)], BOOL], fn: (rt, [v]) => isVariant(v, 'Some') },
  isnone: { about: 'Whether there is no value', min: 1, max: 1, t: [[T('Option', A)], BOOL], fn: (rt, [v]) => isVariant(v, 'None') },
  isok: { group: 'Absence and errors', name: 'isOk', about: 'Whether it worked', wants: 'Result', min: 1, max: 1, t: [[T('Result', A, B)], BOOL], fn: (rt, [v]) => isVariant(v, 'Ok') },
  iserr: { about: 'Whether it failed', min: 1, max: 1, t: [[T('Result', A, B)], BOOL], fn: (rt, [v]) => isVariant(v, 'Err') },
  unwrap: { group: 'Absence and errors', name: 'unwrap', about: 'The value inside. Crashes if there is none', wants: 'either', min: 1, max: 1, fn: (rt, [v], loc) => (isFull(v) ? v.args[0] : fail(v, loc)) },
  unwrapor: { group: 'Absence and errors', name: 'unwrapOr', about: 'The value inside, or another one', wants: 'either', min: 2, max: 2, fn: (rt, [v, other], loc) => (isFull(v) ? v.args[0] : isVariant(v, 'None') || isVariant(v, 'Err') ? other : fail(v, loc)) },
  unwraperr: { group: 'Absence and errors', name: 'unwrapErr', about: 'The error inside. Crashes if there is none', wants: 'Result', min: 1, max: 1, t: [[T('Result', A, B)], B], fn: (rt, [v], loc) => (isVariant(v, 'Err') ? v.args[0] : fail(v, loc)) },
  maperr: { group: 'Absence and errors', name: 'mapErr', about: 'Turns the error into another kind of error', wants: 'Result', min: 2, max: 2, t: [[T('Result', A, B), Fn(B, V)], T('Result', A, V)], fn: function* (rt, [v, f], loc) { return isVariant(v, 'Err') ? variant('Err', yield* rt.call(f, [v.args[0]], loc)) : v; } },

  okor: {
    group: 'Absence and errors', name: 'okOr', about: (cfg) => `The value as Ok, or this error if ${cfg.nullSafety === 'option' ? 'it is None' : 'there is none'}`, wants: 'Result', min: 2, max: 2,
    t: (cfg) => [[cfg.nullSafety === 'option' ? T('Option', A) : { ...A, nullable: cfg.nullSafety === 'nullable' }, B], T('Result', A, B)],
    fn: (rt, [v, error], loc) => { need(rt.cfg.nullSafety !== 'option' || isVariant(v, 'Some') || isVariant(v, 'None'), `okOr works on an Option, not ${typeName(v)}`, loc); return v === null || isVariant(v, 'None') ? variant('Err', error) : variant('Ok', isVariant(v, 'Some') ? v.args[0] : v); },
  },

  // ---- data as text
  jsonread: { group: 'JSON', name: 'jsonRead', about: 'Reads JSON right into the type that is expected here. The error says where something does not fit', min: 1, max: 1, only: ['decoding', 'types'], t: [[STRING], T('Result', A, STRING)], fn: (rt, args, loc) => { throw new PLError('nothing says what to read here', loc); } },
  jsonwrite: { group: 'JSON', name: 'jsonWrite', about: 'Any value as text in JSON, on one line', min: 1, max: 1, only: ['decoding', 'types'], t: [[A], STRING], fn: (rt, [v], loc) => writeJson(rt, v, loc) },

  // ---- tasks
  sleep: { group: 'Tasks', name: 'sleep', about: 'Waits this many milliseconds, or forever with infinity', min: 1, max: 1, t: [[INT], UNIT], from: () => ['Infinity'], waits: true, fn: function* (rt, [ms], loc) {
    const until = rt.timer(ms === INFINITY ? Infinity : Number(plainNumber(numArg(ms, 'sleep', loc))));
    if (rt.cfg.concurrency === 'async_await') return until;
    if (until.endless) yield* rt.sleepForever(loc);
    yield* rt.wait(() => until.done, loc);
  } },
  infinity: { group: 'Tasks', name: 'infinity', about: 'A time that never ends, wherever a number of milliseconds goes', constant: { value: INFINITY, t: T('Infinity') } },
  channel: { group: 'Tasks', name: 'Channel', about: 'A channel that holds this many values', shown: () => [[INT], T('Channel', A)], min: 0, max: 1, only: ['concurrency', 'csp_channels'], fn: (rt, [size = 0]) => ({ k: 'channel', size: Math.max(1, Number(plainNumber(size)) || 0), queue: [] }) },
  alive: { group: 'Tasks', name: 'alive', about: 'Whether an actor still runs', shown: (cfg) => [[leadsTo(cfg, 'a')], BOOL], min: 1, max: 1, only: ['concurrency', 'actors'], fn: (rt, [who], loc) => !(rt.find(who, loc, 'alive works on')?.done ?? true) },
  cast: { group: 'Tasks', name: 'cast', about: 'Sends a message, maybe after some milliseconds, and gives the address back', shown: (cfg) => [[leadsTo(cfg, 'a'), T('message')], leadsTo(cfg, 'a')], min: 2, max: 3, only: ['messageCalls', 'module'], fn: written },
  call: { group: 'Tasks', name: 'call', about: 'Sends a message and waits for the reply, maybe only for some milliseconds', shown: (cfg) => [[leadsTo(cfg, 'a'), T('message')], T('reply')], min: 2, max: 3, only: ['messageCalls', 'module'], fn: written },
  addressas: {
    group: 'Tasks', name: 'addressAs', about: 'The same address with its kind, if it leads to this kind of server, or to one that keeps this protocol', only: ['addressKind', 'as'], min: 2, max: 2, shown: (cfg) => [[leadsTo(cfg, 'a'), T('kind')], Maybe(leadsTo(cfg, 'b'))],
    fn: (rt, [who, kind], loc) => { need(kind?.k === 'actor' || kind?.k === 'protocol', '`actors.as` needs the name of a server or a protocol', loc); return rt.optional(rt.leadsToKind(who, kind, loc), who); },
  },
  replycaller: { group: 'Tasks', name: 'replyCaller', about: 'Gives a reply to somebody who waits, and says whether anybody still did', only: ['laterReplies', 'from'], shown: () => [[T('Caller', A), A], BOOL], min: 1, max: 2, fn: (rt, [to, value], loc) => { need(to?.k === 'caller', `this works on a Caller, not ${typeName(to)}`, loc); return rt.replyTo(to, value); } },
  addressofcaller: { group: 'Tasks', name: 'addressOfCaller', about: 'The address of whoever waits, to monitor it', only: ['laterReplies', 'from'], shown: (cfg) => [[T('Caller', A)], leadsTo(cfg, 'a')], t: [[T('Caller', A)], T('Address')], min: 1, max: 1, fn: (rt, [to], loc) => { need(to?.k === 'caller', `this works on a Caller, not ${typeName(to)}`, loc); return to.item.from.ref ?? to.item.from; } },
  // Programs here are small and end soon, so nobody goes beyond these.
  limitmemory: { group: 'Tasks', name: 'limitMemory', about: 'How much memory the running actor may have, in bytes. With more it crashes', only: ['concurrency', 'actors'], min: 1, max: 1, t: [[INT], UNIT], fn: (rt, [n], loc) => { need(numArg(n, 'actors.limit_memory', loc) >= 1, `an actor cannot do with ${format(n)} bytes of memory`, loc); return null; } },
  limittime: { group: 'Tasks', name: 'limitTime', about: 'How long the running actor may take from now on, in milliseconds. After that it crashes. For a server it counts for the message it is at', only: ['concurrency', 'actors'], min: 1, max: 1, t: [[INT], UNIT], from: () => ['Infinity'], fn: (rt, [ms], loc) => { if (ms !== INFINITY) numArg(ms, 'actors.limit_time', loc); return null; } },
  registered: {
    group: 'Tasks', name: 'registered', about: 'The addresses in a registry', shown: (cfg) => [[callsRegistries(cfg) ? T('registry') : STRING], List(leadsTo(cfg, 'a'))], min: 1, max: 1, only: ['actorAddress', 'registry'], t: [[STRING], List(STRING)], fn: (rt, [which], loc) => {
      const registry = callsRegistries(rt.cfg) ? which?.registry : which;
      need(rt.registries.has(registry), callsRegistries(rt.cfg) ? `registered needs a registry, not ${format(which)}` : `there is no registry called \`${format(which)}\``, loc);
      return [...rt.names.values()].filter((ref) => !ref.task.done && rt.registryOf(ref.address, loc) === registry && (rt.across.has(registry) || ref.task.node === rt.current.node)).map((ref) => ref.address);
    },
  },

  taskasync: { group: 'Tasks', name: 'taskAsync', about: 'Runs a function in an actor of its own, and goes on at once', only: ['tasks', 'module'], min: 1, max: 1, t: [[Fn(A)], T('Task', A)], fn: (rt, [f], loc) => rt.startWork(f, [], loc) },
  taskawait: { group: 'Tasks', name: 'taskAwait', about: 'Waits for what comes out of a task, maybe only for some milliseconds. A crash in there is an error here, which says why', only: ['tasks', 'module'], min: 1, max: 2, t: [[T('Task', A), INT], Fallible(A)], shown: () => [[T('Task', A)], Fallible(A)], limit: 1, fn: function* (rt, [task, ms], loc) {
    const { value, error } = yield* rt.waitForWork(task, ms, loc);
    return rt.outcome(error, value, loc);
  } },
  taskmap: { group: 'Tasks', name: 'taskMap', about: 'Applies a function to every item, all at the same time, and gives the results in the order of the items, or the first error', only: ['tasks', 'module'], min: 2, max: 2, t: [[List(A), Fn(A, B)], Fallible(List(B))], fn: function* (rt, [items, f], loc) {
    const all = listArg(items, 'tasks.map', loc).map((item) => rt.startWork(f, [item], loc));
    const out = [];
    for (const task of all) {
      const { value, error } = yield* rt.waitForWork(task, INFINITY, loc);
      if (error) return rt.outcome(error, null, loc);
      out.push(value);
    }
    return rt.outcome(null, out, loc);
  } },

  // ---- tables. What goes in or out is a copy, so nobody changes it from elsewhere
  tablenew: ofTables('tableNew', 'A new table without entries. All who have it see the same', [], T('Table', K, V), () => ({ k: 'table', entries: new Map() })),
  tableview: ofTables('tableView', 'The same table, for somebody who only looks', [T('Table', K, V)], T('View', K, V), (rt, [t]) => ({ ...t, looks: true })),
  tableget: ofTables('tableGet', 'The value at a key, if there is one', [T('View', K, V), K], Maybe(V), (rt, [t, key]) => { const found = t.entries.get(keyOf(key, rt.how)); return rt.optional(Boolean(found), deepCopy(found?.[1])); }),
  tablehaskey: ofTables('tableHasKey', 'Whether the key is there', [T('View', K, V), K], BOOL, (rt, [t, key]) => t.entries.has(keyOf(key, rt.how))),
  tablelength: ofTables('tableLength', 'How many entries there are', [T('View', K, V)], INT, (rt, [t]) => t.entries.size),
  tableput: ofTables('tablePut', 'Adds an entry, or replaces its value', [T('Table', K, V), K, V], UNIT, (rt, [t, key, value]) => { t.entries.set(keyOf(key, rt.how), [deepCopy(key), deepCopy(value)]); }),
  tableremove: ofTables('tableRemove', 'Takes an entry out, if it is there', [T('Table', K, V), K], UNIT, (rt, [t, key]) => { t.entries.delete(keyOf(key, rt.how)); }),
  tableadd: ofTables('tableAdd', 'Adds to a number and gives the sum, in one step. A key that is not there counts as 0', [T('Table', K, V), K, V], V, (rt, [t, key, amount], loc) => {
    const at = keyOf(key, rt.how);
    const sum = t.entries.has(at) ? rt.arithmetic('+', t.entries.get(at)[1], amount, loc) : numArg(amount, 'tables.add', loc);
    t.entries.set(at, [deepCopy(key), sum]);
    return sum;
  }),

  // ---- the world outside
  httpget: {
    group: 'Network', name: 'httpGet', about: 'Fetches a page', min: 1, max: 1, part: 'http', t: (cfg) => [[STRING], failsToFetch(cfg) ? Fallible(T('Response')) : T('Response')], waits: true, fn: function* (rt, [url], loc) {
      need(typeof url === 'string', 'httpGet needs a URL string', loc);
      const pending = rt.timer(latencyOf(url), response(url, rt.cfg));
      if (rt.cfg.concurrency === 'async_await') return pending;
      yield* rt.wait(() => pending.done, loc);
      if (!failsToFetch(rt.cfg)) return pending.value;
      return rt.outcome(/^https?:\/\/[^/]*\.invalid(?=[:/]|$)/.test(url) ? `cannot fetch ${url}: there is no such host` : null, pending.value, loc);
    },
  },
  readfile: { group: 'Files', name: 'readFile', about: 'Everything in a file, by its path', min: 1, max: 1, part: 'files', t: [[STRING], Fallible(STRING)], fn: (rt, [path], loc) => rt.outcome(missing(rt, path, 'readFile', loc), rt.disk.get(path), loc) },
  readfilebytes: { group: 'Files', name: 'readFileBytes', about: 'Everything in a file, also if it is no text', only: ['bytesType', 'own'], min: 1, max: 1, part: 'files', t: [[STRING], Fallible(BYTES)], fn: (rt, [path], loc) => { const problem = missing(rt, path, 'readFileBytes', loc); return rt.outcome(problem, problem ? null : encoded(rt.disk.get(path)), loc); } },
  readlines: { group: 'Files', name: 'readLines', about: 'The lines of a file, by its path', min: 1, max: 1, part: 'files', t: [[STRING], Fallible(List(STRING))], fn: (rt, [path], loc) => { const problem = missing(rt, path, 'readLines', loc); return rt.outcome(problem, problem ? null : rt.disk.get(path).split('\n'), loc); } },
  open: { group: 'Files', name: 'open', about: 'Opens a file', min: 1, max: 1, part: 'files', t: [[STRING], Fallible(FILE)], fn: (rt, [path], loc) => { const found = rt.disk.has(textArg(path, 'open', loc)); return rt.outcome(found ? null : `there is no file ${path}`, found && rt.open(path, rt.disk.get(path), loc), loc); } },
  readall: { group: 'Files', name: 'readAll', about: 'Everything in an open file', min: 1, max: 1, part: 'files', t: [[FILE], STRING], fn: (rt, [file], loc) => fileArg(file, loc).content },
  readline: { group: 'Files', name: 'readLine', about: 'The next line, if there is one', min: 1, max: 1, part: 'files', t: [[FILE], Maybe(STRING)], fn: (rt, [file], loc) => { const at = fileArg(file, loc).at ?? 0, lines = file.content.split('\n'); file.at = at + 1; return rt.optional(at < lines.length, lines[at]); } },
  writeline: { group: 'Files', name: 'writeLine', about: 'Adds a line at the end', min: 2, max: 2, part: 'files', t: [[FILE, STRING], UNIT], fn: (rt, [file, line], loc) => { fileArg(file, loc).content += `\n${textArg(line, 'writeLine', loc)}`; } },
  close: { group: 'Files', name: 'close', about: 'Closes a file', min: 1, max: 1, part: 'files', t: [[FILE], UNIT], fn: (rt, [file], loc) => rt.close(file, loc) },
  writefile: { group: 'Files', name: 'writeFile', about: 'Makes a file with this text, or puts it in the place of what was there', ...MODULES_ONLY, min: 2, max: 2, part: 'files', t: [[STRING, STRING], Fallible(UNIT)], fn: (rt, [path, text], loc) => putFile(rt, path, textArg(text, 'files.write', loc), loc) },
  appendfile: { group: 'Files', name: 'appendFile', about: 'Adds a text at the end of a file, and makes the file if there is none', ...MODULES_ONLY, min: 2, max: 2, part: 'files', t: [[STRING, STRING], Fallible(UNIT)], fn: (rt, [path, text], loc) => putFile(rt, path, (rt.disk.get(textArg(path, 'files.append', loc)) ?? '') + textArg(text, 'files.append', loc), loc) },
  fileexists: { group: 'Files', name: 'fileExists', about: 'Whether there is such a file', ...MODULES_ONLY, min: 1, max: 1, part: 'files', t: [[STRING], BOOL], fn: (rt, [path], loc) => rt.disk.has(textArg(path, 'files.exists', loc)) },
  deletefile: { group: 'Files', name: 'deleteFile', about: 'Deletes a file', ...MODULES_ONLY, min: 1, max: 1, part: 'files', t: [[STRING], Fallible(UNIT)], fn: (rt, [path], loc) => { const problem = missing(rt, path, 'files.delete', loc); rt.disk.delete(path); return rt.outcome(problem, undefined, loc); } },

  // ---- around a program, only in modules: these names are too common to stand alone
  listfirst: { group: 'Lists', name: 'first', about: 'The first item, if there is one', ...MODULES_ONLY, min: 1, max: 1, t: [[List(A)], Maybe(A)], fn: (rt, [xs], loc) => rt.optional(listArg(xs, 'first', loc).length > 0, xs[0]) },
  listlast: { group: 'Lists', name: 'last', about: 'The last item, if there is one', ...MODULES_ONLY, min: 1, max: 1, t: [[List(A)], Maybe(A)], fn: (rt, [xs], loc) => rt.optional(listArg(xs, 'last', loc).length > 0, xs.at(-1)) },
  listfind: { group: 'Lists', name: 'find', about: 'The first item for which the function is true, if there is one', ...MODULES_ONLY, min: 2, max: 2, t: [[List(A), Fn(A, BOOL)], Maybe(A)], fn: function* (rt, [xs, f], loc) { for (const x of listArg(xs, 'find', loc)) if (rt.bool(yield* rt.call(f, [x], loc), loc)) return rt.optional(true, x); return rt.optional(false); } },
  listany: { group: 'Lists', name: 'any', about: 'Whether the function is true for at least one item', ...MODULES_ONLY, min: 2, max: 2, t: [[List(A), Fn(A, BOOL)], BOOL], fn: function* (rt, [xs, f], loc) { for (const x of listArg(xs, 'any', loc)) if (rt.bool(yield* rt.call(f, [x], loc), loc)) return true; return false; } },
  listall: { group: 'Lists', name: 'all', about: 'Whether the function is true for every item, which it is if there are none', ...MODULES_ONLY, min: 2, max: 2, t: [[List(A), Fn(A, BOOL)], BOOL], fn: function* (rt, [xs, f], loc) { for (const x of listArg(xs, 'all', loc)) if (!rt.bool(yield* rt.call(f, [x], loc), loc)) return false; return true; } },
  listtake: { group: 'Lists', name: 'take', about: 'The first items, at most so many', ...MODULES_ONLY, min: 2, max: 2, t: [[List(A), INT], List(A)], fn: (rt, [xs, n], loc) => listArg(xs, 'take', loc).slice(0, countOf(n, 'lists.take', loc)) },
  listdrop: { group: 'Lists', name: 'drop', about: 'What is left without the first items', ...MODULES_ONLY, min: 2, max: 2, t: [[List(A), INT], List(A)], fn: (rt, [xs, n], loc) => listArg(xs, 'drop', loc).slice(countOf(n, 'lists.drop', loc)) },
  writeout: { group: 'Basics', name: 'writeOut', about: 'Writes a text without ending the line', ...MODULES_ONLY, min: 1, max: 1, t: [[STRING], UNIT], fn: (rt, [text], loc) => rt.write(textArg(text, 'io.write', loc)) },
  readinput: { group: 'Basics', name: 'readInput', about: 'The next line somebody types, if there is one', ...MODULES_ONLY, min: 0, max: 0, t: [[], Maybe(STRING)], fn: (rt) => rt.optional(false) },
  arguments: { group: 'System', name: 'arguments', about: 'What stands behind the program on the command line', ...MODULES_ONLY, min: 0, max: 0, t: [[], List(STRING)], fn: () => [] },
  environment: { group: 'System', name: 'environment', about: 'What a name stands for in the environment, if it is there', ...MODULES_ONLY, min: 1, max: 1, t: [[STRING], Maybe(STRING)], fn: (rt, [name], loc) => { textArg(name, 'system.env', loc); return rt.optional(false); } },
  logdebug: logs('debug', 'Says what only helps to find a mistake. Usually nobody sees it'),
  loginfo: logs('info', 'Says what happened, with values that have names: a map or a struct'),
  logwarn: logs('warn', 'Says what is odd, while the program can go on'),
  logerror: logs('error', 'Says what did not work, and somebody should look at'),
  exitprogram: { group: 'System', name: 'exitProgram', about: 'Ends the whole program at once. 0 says that all went well', ...MODULES_ONLY, min: 1, max: 1, t: [[INT], UNIT], fn: (rt, [code], loc) => {
    const n = numArg(code, 'system.exit', loc);
    need(n >= 0 && n <= 255, `a program ends with a number from 0 to 255, not ${format(n)}`, loc);
    throw new ProgramEnd(Number(plainNumber(n)));
  } },
  now: { group: 'Time', name: 'now', about: 'This moment, in milliseconds since 1970', ...MODULES_ONLY, min: 0, max: 0, t: [[], INT], fn: (rt, _, loc) => whole(rt, rt.began + rt.clock, loc) },
  ticks: { group: 'Time', name: 'ticks', about: 'Milliseconds that only go up, to see how long something takes', ...MODULES_ONLY, min: 0, max: 0, t: [[], INT], fn: (rt, _, loc) => whole(rt, rt.clock, loc) },
  weekday: { group: 'Time', name: 'weekday', about: 'The day of the week of a moment, from 1 for Monday to 7 for Sunday, in UTC', ...MODULES_ONLY, min: 1, max: 1, t: [[INT], INT], fn: (rt, [ms], loc) => whole(rt, (dateOf(ms, 'time.weekday', loc).getUTCDay() + 6) % 7 + 1, loc) },
  toiso: { group: 'Time', name: 'toIso', about: 'A moment as other programs write it, like 2026-12-24T07:27:35.599Z', ...MODULES_ONLY, min: 1, max: 1, t: [[INT], STRING], fn: (rt, [ms], loc) => dateOf(ms, 'time.to_iso', loc).toISOString() },
  parseiso: { group: 'Time', name: 'parseIso', about: 'The moment a text like 2026-12-24 or 2026-12-24T07:27:35+07:00 stands for, if it is one', ...MODULES_ONLY, min: 1, max: 1, t: [[STRING], Maybe(INT)], fn: (rt, [text], loc) => { const ms = momentOf(textArg(text, 'time.parse_iso', loc)); return rt.optional(ms !== null, ms === null ? null : whole(rt, ms, loc)); } },
  randomint: { group: 'Chance', name: 'randomInt', about: 'Any whole number between these two, which can come up themselves', ...MODULES_ONLY, min: 2, max: 2, t: [[INT, INT], INT], fn: (rt, [from, to], loc) => {
    const [a, b] = [from, to].map((n) => BigInt(plainNumber(numArg(n, 'random.int', loc))));
    need(a <= b, `there is no number from ${a} to ${b}`, loc);
    return rt.fit(a + chance() % (b - a + 1n), loc);
  } },
  randomfloat: { group: 'Chance', name: 'randomFloat', about: 'A number from 0.0 up to 1.0, but never 1.0 itself', ...MODULES_ONLY, min: 0, max: 0, t: [[], FLOAT], fn: () => float(Math.random()) },
  randombytes: { group: 'Chance', name: 'randomBytes', about: 'So many bytes that nobody can guess', ...MODULES_ONLY, min: 1, max: 1, t: [[INT], BYTES], fn: (rt, [n], loc) => { const count = Number(plainNumber(numArg(n, 'random.bytes', loc))); need(count >= 0 && count <= 65536, `cannot make ${count} bytes`, loc); return new Bytes([...crypto.getRandomValues(new Uint8Array(count))]); } },
  randompick: { group: 'Chance', name: 'randomPick', about: 'One of a list, if there is any', ...MODULES_ONLY, min: 1, max: 1, t: [[List(A)], Maybe(A)], fn: (rt, [list], loc) => { const all = listArg(list, 'random.pick', loc); return rt.optional(all.length > 0, all[Math.floor(Math.random() * all.length)]); } },
  randomshuffle: { group: 'Chance', name: 'randomShuffle', about: 'The same list in any order', ...MODULES_ONLY, min: 1, max: 1, t: [[List(A)], List(A)], fn: (rt, [list], loc) => listArg(list, 'random.shuffle', loc).map((item) => [Math.random(), item]).sort((a, b) => a[0] - b[0]).map((x) => x[1]) },
  free: {
    group: 'Memory', name: 'free', about: 'Gives the memory of a value back', min: 1, max: 1, only: ['memory', 'manual'], t: [[A], UNIT], fn: (rt, [v], loc) => {
      need(v?.k === 'struct', `only heap values can be freed, not ${typeName(v)}`, loc);
      need(!v.freed, `double free: this ${v.type} was already released`, loc);
      v.freed = true;
      rt.freed++;
    },
  },
};

// ---- types that make a value of themselves
const parsed = (rt, v, loc) => { const n = parseDecimal(v); need(n, `${JSON.stringify(v)} is no decimal number`, loc); return n; };
BUILTINS.decimal = {
  group: 'Numbers', name: 'Decimal', about: 'An exact decimal number from a text like "1.10", or from a whole number', only: ['decimals', 'builtin'], min: 1, max: 1, t: [[STRING], DECIMAL], from: (cfg) => ['String', 'Int', ...sizedTypes(cfg)],
  fn: (rt, [v], loc) => { need(typeof v === 'string' || isWhole(v), `Decimal takes a text or a whole number, not ${typeName(v)}`, loc); return typeof v === 'string' ? parsed(rt, v, loc) : toDecimal(v); },
};
for (const type of sizedTypes({ intSizes: 'sized' })) {
  BUILTINS[type.toLowerCase()] = {
    ...(type === 'U8' && { group: 'Numbers', shown: () => [[INT], T('U8')] }), name: type, about: 'The same number in another size. Crashes if it does not fit. There is one for every size', only: ['intSizes', 'sized'], min: 1, max: 1, t: [[INT], T(type)], from: (cfg) => ['Int', ...sizedTypes(cfg)],
    fn: (rt, [n], loc) => { need(isWhole(n), `${type} takes a whole number, not ${typeName(n)}`, loc); return rt.sized(type, plainNumber(n), loc, true); },
  };
}

/** The same function with everything settled that depends on the language. */
const settled = new WeakMap();
function settle(b, cfg) {
  if (![b.t, b.about, b.from, b.min].some((x) => typeof x === 'function')) return b;
  if (!settled.has(cfg)) settled.set(cfg, new Map());
  const known = settled.get(cfg);
  if (!known.has(b)) known.set(b, { ...b, ...(typeof b.min === 'function' && { min: b.min(cfg) }), ...(typeof b.t === 'function' && { t: b.t(cfg) }), ...(typeof b.about === 'function' && { about: b.about(cfg) }), ...(b.from && { from: b.from(cfg) }) });
  return known.get(b);
}

// ---- modules --------------------------------------------------------------
const isText = (v) => typeof v === 'string', isKind = (k) => (v) => v?.k === k;
/** A function that works on several kinds of value, kept to one of them. */
/** How many items to take, where less than none is none. */
const countOf = (n, name, loc) => Math.max(0, Number(plainNumber(numArg(n, name, loc))));
const only = (key, what, test, ...t) => ({ key, what, test, t });
const [aList, aMap, aSet, aText] = [['lists', Array.isArray], ['maps', isKind('map')], ['sets', isKind('set')], ['text', isText]];

/** Where a function stands if the library is in modules: with those that work on the same thing. */
const MODULES = {
  io: { print: 'print', inspect: 'inspect', write: 'writeout', readLine: 'readinput' },
  lists: {
    length: only('length', ...aList, [List(A)], INT), isEmpty: only('isempty', ...aList, [List(A)], BOOL), get: only('get', ...aList, [List(A), INT], Maybe(A)), contains: only('contains', ...aList, [List(A), A], BOOL),
    append: 'append', reverse: 'reverse', join: 'join', sum: 'sum', sort: 'sort', sortBy: 'sortby', map: 'map', filter: 'filter', reduce: 'reduce', forEach: 'foreach', enumerate: 'enumerate', range: 'range',
    first: 'listfirst', last: 'listlast', find: 'listfind', any: 'listany', all: 'listall', take: 'listtake', drop: 'listdrop',
  },
  maps: {
    from: 'dict', length: only('length', ...aMap, [Dict], INT), isEmpty: only('isempty', ...aMap, [Dict], BOOL), get: only('get', ...aMap, [Dict, K], Maybe(V)), remove: only('remove', ...aMap, [Dict, K], Dict),
    put: 'put', hasKey: 'haskey', keys: 'keys', values: 'values',
  },
  sets: {
    from: 'set', length: only('length', ...aSet, [Group], INT), isEmpty: only('isempty', ...aSet, [Group], BOOL), contains: only('contains', ...aSet, [Group, A], BOOL), remove: only('remove', ...aSet, [Group, A], Group),
    add: 'add', union: 'union', intersection: 'intersection', difference: 'difference', items: 'items',
  },
  strings: {
    from: 'str', length: only('length', ...aText, [STRING], INT), isEmpty: only('isempty', ...aText, [STRING], BOOL), contains: only('contains', ...aText, [STRING, STRING], BOOL),
    startsWith: 'startswith', split: 'split', trim: 'trim', replace: 'replace', upper: 'upper', lower: 'lower', parseInt: 'parseint', chars: 'chars', char: 'char', bytes: 'bytes', fromBytes: 'frombytes',
  },
  bytes: {
    at: 'byteat', slice: 'bytesslice', find: 'bytesfind', startsWith: 'bytesstartwith', join: 'joinbytes', fromList: 'bytesfromlist', toList: 'bytestolist', toBase64: 'tobase64', fromBase64: 'frombase64', toHex: 'tohex', fromHex: 'fromhex',
    length: only('length', 'Bytes', isKind('bytes'), [BYTES], INT), isEmpty: only('isempty', 'Bytes', isKind('bytes'), [BYTES], BOOL),
  },
  math: { toFloat: 'tofloat', toInt: 'toint', round: 'round', sqrt: 'sqrt', abs: 'abs', min: 'min', max: 'max', div: 'div' },
  options: { isSome: 'issome', isNone: 'isnone', unwrap: only('unwrap', 'an Option', isOption, [T('Option', A)], A), unwrapOr: only('unwrapor', 'an Option', isOption, [T('Option', A), A], A), okOr: 'okor' },
  results: { isOk: 'isok', isErr: 'iserr', unwrap: only('unwrap', 'a Result', isResult, [T('Result', A, B)], A), unwrapOr: only('unwrapor', 'a Result', isResult, [T('Result', A, B), A], A), unwrapErr: 'unwraperr', mapErr: 'maperr' },
  files: { read: 'readfile', readBytes: 'readfilebytes', lines: 'readlines', open: 'open', readAll: 'readall', readLine: 'readline', writeLine: 'writeline', close: 'close', write: 'writefile', append: 'appendfile', exists: 'fileexists', delete: 'deletefile' },
  http: { get: 'httpget' },
  json: { read: 'jsonread', write: 'jsonwrite' },
  time: { sleep: 'sleep', infinity: 'infinity', now: 'now', ticks: 'ticks', weekday: 'weekday', toIso: 'toiso', parseIso: 'parseiso' },
  random: { int: 'randomint', float: 'randomfloat', bytes: 'randombytes', pick: 'randompick', shuffle: 'randomshuffle' },
  system: { args: 'arguments', env: 'environment', exit: 'exitprogram' },
  log: { debug: 'logdebug', info: 'loginfo', warn: 'logwarn', error: 'logerror' },
  actors: { cast: 'cast', call: 'call', alive: 'alive', as: 'addressas', registered: 'registered', limitMemory: 'limitmemory', limitTime: 'limittime', reply: 'replycaller', address: 'addressofcaller' },
  tasks: { async: 'taskasync', await: 'taskawait', map: 'taskmap' },
  tables: { new: 'tablenew', view: 'tableview', get: 'tableget', hasKey: 'tablehaskey', length: 'tablelength', put: 'tableput', remove: 'tableremove', add: 'tableadd' },
  assert: { isTrue: 'assert', equal: 'assertequal' },
  memory: { free: 'free' },
};
function isOption(v) { return isVariant(v, 'Some') || isVariant(v, 'None'); }
function isResult(v) { return isVariant(v, 'Ok') || isVariant(v, 'Err'); }

/** The parser turns these into messages, so only a mistake gets here. */
function written(rt, args, loc) { throw new PLError('write the address and the message where it is sent, as in `actors.cast(to, Message())`', loc); }

/** What each kind of value counts, for the words of the export. */
const COUNTS = { lists: 'items', maps: 'entries', sets: 'values', strings: 'characters', bytes: 'bytes' };
const ABOUT = {
  length: (m) => `How many ${COUNTS[m]} there are`, isempty: (m) => `Whether there are no ${COUNTS[m]}`,
  get: (m) => (m === 'lists' ? 'The item at a position, if there is one' : 'The value at a key, if there is one'),
  contains: (m) => (m === 'strings' ? 'Whether a text is part of another' : `Whether ${m === 'lists' ? 'an item is in a list' : 'a value is in a set'}`),
  remove: (m) => (m === 'sets' ? 'A new set without this value' : 'A new map without this key'),
};

/** Whether functions of the language stand in modules. */
export const inModules = (cfg) => cfg.stdlibNames === 'modules' && applies('stdlibNames', cfg);

const HOMES = new Map();
for (const [module, functions] of Object.entries(MODULES)) {
  for (const [name, x] of Object.entries(functions)) {
    const key = x.key ?? x;
    HOMES.set(key, [...(HOMES.get(key) ?? []), { module, name }]);
  }
}
HOMES.set('tostring', [{ module: 'strings', name: 'from' }]);
HOMES.set('len', HOMES.get('length'));

/** What works on an open file that is a value. */
const OPEN_FILE = new Set(['open', 'readall', 'readline', 'writeline', 'close']);

const made = new WeakMap();
/** `strings.length`: what the function of a module is, by its canonical name. */
function inModule(full, cfg) {
  if (!inModules(cfg)) return null;
  const [module, name] = full.split('.');
  if (!Object.hasOwn(MODULES, module)) return null;
  if (module === 'json' && !readsTypes(cfg)) return null;
  if (module === 'random' && name === 'bytes' && cfg.bytesType !== 'own') return null;
  if ((module === 'sets' && cfg.sets !== 'builtin') || (module === 'bytes' && cfg.bytesType !== 'own')) return null;
  if ((module === 'options' && name !== 'okor' && cfg.nullSafety !== 'option') || (module === 'results' && cfg.errors !== 'result')) return null;
  const own = Object.keys(MODULES[module]).find((n) => n.toLowerCase() === name);
  const x = own && MODULES[module][own];
  const b = x && !(cfg.stdlib === 'small' && packageOf(x.key ?? x, cfg)) && builtin(x.key ?? x, cfg);
  if (!b) return null;
  if (!made.has(b)) made.set(b, new Map());
  const known = made.get(b);
  if (!known.has(full)) {
    known.set(full, { ...b, key: x.key ?? x, name: `${module}.${own}`, ...(x.key && {
      t: x.t, shown: null, ...(ABOUT[x.key] && { about: ABOUT[x.key](module) }),
      fn: (rt, args, loc) => { need(x.test(args[0]), `${module}.${own} works on ${x.what}, not ${typeName(args[0])}`, loc); return b.fn(rt, args, loc); },
    }) });
  }
  return known.get(full);
}

/** The modules of a design, each with the canonical names of its functions. */
export const libraryModules = (cfg) => (inModules(cfg) ? Object.entries(MODULES)
  .map(([module, functions]) => ({ module, names: Object.keys(functions).map((n) => `${module}.${n}`.toLowerCase()).filter((n) => inModule(n, cfg)) }))
  .filter((m) => m.names.length)
  .concat(hasServices(cfg) ? Object.keys(SOURCES).filter((module) => !Object.hasOwn(MODULES, module)).map((module) => ({ module, names: [] })) : []) : []);

/** Every module that has the function with this name, as { module, name }. `Add` is a message or a type, and never a function. */
export const homesOf = (name, cfg) => (inModules(cfg) && !/^\p{Lu}/u.test(name) ? HOMES.get(canonicalName(name)) ?? [] : []).filter((x) => inModule(`${x.module}.${x.name}`.toLowerCase(), cfg));

/** Whether functions of the language can only be called as such, and not as `value.name()`. */
export const onlyFunctions = (cfg) => cfg.libraryCalls === 'function' && applies('libraryCalls', cfg);

const KINDS = { List: 'lists', Map: 'maps', Set: 'sets', String: 'strings', Bytes: 'bytes', Option: 'options', Result: 'results', File: 'files' };
/** What to write instead of `value.name()`, for a value of this type. */
export function asFunction(name, type, cfg) {
  if (!onlyFunctions(cfg) || !builtin(canonicalName(name), cfg)) return '';
  const homes = homesOf(name, cfg);
  const home = homes.find((h) => h.module === KINDS[type]) ?? homes[0];
  return `. The functions of the library are no methods: write \`${home ? `${home.module}.` : ''}${name}(...)\``;
}

/** Looks a builtin up, honouring features that only exist in some languages. */
export function builtin(canonical, cfg) {
  if (canonical.includes('.')) return inModule(canonical, cfg);
  const b = Object.hasOwn(BUILTINS, canonical) ? BUILTINS[canonical] : null;
  if (OPEN_FILE.has(canonical) && opensActors(cfg)) return null;
  if (!b || (b.only?.[0] === 'decoding' && !readsTypes(cfg))) return null;
  return !b.only || (cfg[b.only[0]] === b.only[1] && applies(b.only[0], cfg)) ? settle(b, cfg) : null;
}

/** The package a function comes from where the standard library is small. */
export const packageOf = (canonical, cfg) => (cfg.stdlib === 'small' ? builtin(canonical, cfg)?.part ?? null : null);
