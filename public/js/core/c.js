import { PLError } from './errors.js';
import { sizedTypes } from './lexer.js';
import { Bytes, NONE, Sized, float, plainNumber, shortName, sizeLimits, smallest, struct, tuple, variant } from './values.js';

/**
 * `extern "libm.so.6" do ... end`: the functions of a C library and the types that only it can make. A
 * block is taken apart into declarations before anything is linked, and everybody else sees functions
 * like any other: what C writes to its parameters is a part of the result.
 */

const type = (name, ...args) => ({ name, args });
const UNIT = type('Unit');
/** What C calls these has a name in every design, also in one whose own numbers all have the same size. */
const NUMBERS = new Set(['I8', 'I16', 'I32', 'I64', 'U8', 'U16', 'U32', 'U64']);
export const isCType = (name) => NUMBERS.has(name) || name === 'F32' || name === 'Out' || name === 'InOut';

/** Functions with any number of values at the end, which go over in another way. */
const VARIADIC = new Set(`printf fprintf dprintf sprintf snprintf asprintf wprintf fwprintf swprintf scanf fscanf sscanf syslog open open64 openat openat64
  fcntl fcntl64 ioctl prctl syscall execl execlp execle semctl mq_open ptrace mremap
  curl_easy_setopt curl_easy_getinfo curl_multi_setopt curl_share_setopt sqlite3_config sqlite3_db_config sqlite3_mprintf sqlite3_snprintf sqlite3_log gzprintf`.split(/\s+/));

/** A type as the rest of the program calls it, with a note of what it is in C. */
function named(t, cfg) {
  if (!t) return t;
  const own = t.name === 'F32' ? 'Float' : NUMBERS.has(t.name) && !sizedTypes(cfg).includes(t.name) ? 'Int' : null;
  return own ? { ...t, name: own, c: t.name } : { ...t, ...(t.args && { args: t.args.map((a) => named(a, cfg)) }) };
}

/** The declarations that a block stands for. */
export function declarationsOf(node, cfg) {
  const types = node.types.map((t) => ({ type: 'TypeDecl', kind: 'adt', fromC: true, name: t.name, vis: t.vis, typeParams: [], variants: [], loc: t.loc }));
  return [...types, ...node.functions.map((f) => {
    const params = f.params.map((p) => {
      const way = ['Out', 'InOut'].includes(p.ann?.name) && p.ann.args.length === 1 ? p.ann.name : null;
      return { name: p.name, way, ann: named(way ? p.ann.args[0] : p.ann, cfg), loc: p.loc };
    });
    const ret = named(f.ret, cfg);
    const gives = [...(ret && ret.name !== 'Unit' ? [ret] : []), ...params.filter((p) => p.way).map((p) => p.ann)];
    // How much room there is for bytes is said by whoever calls.
    const takes = params.filter((p) => p.way !== 'Out' || p.ann.name === 'Bytes').map((p) => ({ name: p.name, ann: p.way === 'Out' ? type('Int') : p.ann, loc: p.loc }));
    return {
      type: 'ExternDecl', name: f.name, symbol: f.symbol, vis: f.vis, loc: f.loc, params: takes, ret: gives.length > 1 ? type('Tuple', ...gives) : gives[0] ?? UNIT,
      c: { library: node.library, runs: node.runs, open: Boolean(f.typeParams?.length), params, ret: ret ?? UNIT, loc: f.loc },
    };
  })];
}

// ---- types ------------------------------------------------------------------
/** What stands for a type in C, one letter each: a whole number, a double, a float, a bool, a pointer, nothing. */
const LETTERS = { Float: 'd', Bool: 'b', String: 'p', Bytes: 'p', Unit: 'v' };
const SAID = { n: 'a whole number', d: 'a Float', f: 'a F32', b: 'a Bool', p: 'a pointer', v: 'nothing' };

/** A type without what may be missing and without a new name around it. */
function insideOf(ann, types) {
  const isOption = ann.name === 'Option' && ann.args?.length === 1, isMissing = isOption || Boolean(ann.nullable);
  let inner = isOption ? ann.args[0] : ann;
  const around = [];
  for (let decl = types.get(inner.name); decl?.distinct && !around.includes(decl); decl = types.get(inner.name)) { around.push(decl); inner = decl.variants[0].fields[0].ann; }
  const isPointer = Boolean(types.get(inner.name)?.fromC);
  const letter = inner.c === 'F32' ? 'f' : isPointer ? 'p' : inner.name === 'Int' || NUMBERS.has(inner.name) ? 'n' : Object.hasOwn(LETTERS, inner.name) ? LETTERS[inner.name] : null;
  return { inner, around, isOption, isMissing, isPointer, letter };
}

/** Why a type cannot go over to C or come from there, or null. */
function wrongType({ ann, way }, isResult, types, cfg, say) {
  const { inner, isMissing, isPointer, letter } = insideOf(ann, types);
  if (!letter) return `${say(inner)} does not go over to C. What does is a whole number, Float, F32, Bool, String, Bytes, and a \`type\` from an \`extern\``;
  const none = (t) => (cfg.nullSafety === 'option' ? type('Option', t) : { ...t, nullable: cfg.nullSafety === 'nullable' });
  if (letter === 'v') return isResult && !isMissing ? null : `${say(UNIT)} is only what a function gives that gives nothing`;
  if (inner.name === 'String' && way) return `a text that C hands out this way has to be given back to C, and ${cfg.name} does not know how. Declare a type for it, like \`type Text\`, and take \`${say(type(way, none(type('Text'))))}\``;
  if (isPointer && way && !isMissing && cfg.nullSafety !== 'classic_null') return `C may leave NULL there, above all if something went wrong: write \`${say(none(ann))}\` in it`;
  if (isMissing && (letter !== 'p' || (way && !isPointer))) return `${say(inner)} is never NULL for C, so it cannot be missing. A String, Bytes and a \`type\` from an \`extern\` can, as they are pointers${inner.name === 'Bytes' ? ', but there has to be room for what C writes' : ''}`;
  return null;
}

/** What is wrong with the declaration of a function, as pairs of a message and a place. */
export function problemsOf(node, types, cfg, say) {
  const { c, name, symbol, loc } = node, found = [];
  if (c.open) return [[`\`${name}\` is a function of C, which knows no open types`, loc]];
  if (!c.library || c.library.includes('\0') || (c.library.includes('/') && !c.library.startsWith('/'))) found.push([`\`${c.library}\` is no name of a C library. It is like \`libz.so.1\`, which the system finds, or a whole path that begins with /`, loc]);
  if (!symbol || symbol.includes('\0')) found.push([`\`${symbol}\` is no name of a function in C`, loc]);
  if (VARIADIC.has(symbol)) found.push([`\`${symbol}\` takes any number of values at its end, and ${cfg.name} cannot hand those to C: they can go another way than others. Take a function without that, or write a small one in C around it`, loc]);
  c.params.forEach((p, i) => {
    const at = p.loc ?? loc;
    if (p.name !== '_' && c.params.findIndex((q) => q.name === p.name) < i) found.push([`two parameters are called \`${p.name}\``, at]);
    const why = p.ann ? wrongType(p, false, types, cfg, say) : `\`${p.name}\` in \`${name}\` needs a type`;
    if (why) found.push([why, at]);
  });
  const why = wrongType({ ann: c.ret, way: null }, true, types, cfg, say);
  if (why) found.push([why, loc]);
  return found;
}

/** Why the simulator cannot call this, or null. A compiler never knows that, so it comes after everything else. */
export function notHere({ c, symbol }, types) {
  const there = Object.hasOwn(LIBRARIES, c.library) && Object.hasOwn(LIBRARIES[c.library], symbol) && LIBRARIES[c.library][symbol];
  if (!there) return `the simulator has no \`${symbol}\` of \`${c.library}\`. It loads no C library, and only knows ${Object.entries(LIBRARIES).map(([name, all]) => `${Object.keys(all).join(', ')} of \`${name}\``).join(', and ')}`;
  // A real library does not say what it takes. A call that does not fit would only do something odd.
  const [ret, takes] = [insideOf(c.ret, types).letter, c.params.map((p) => { const { letter, inner } = insideOf(p.ann, types); return `${p.way && inner.name !== 'Bytes' ? '>' : ''}${letter}`; })];
  const [, gives, wants] = /^(.)\((.*)\)$/.exec(there[0]);
  if ((ret === gives || ret === 'v') && takes.join(',') === wants) return null;
  const what = (w) => (w[0] === '>' ? `a place for ${SAID[w[1]]}` : SAID[w]);
  return `\`${symbol}\` is another function in C: it takes ${wants ? wants.split(',').map(what).join(', ') : 'nothing'}, and gives ${SAID[gives]}`;
}

// ---- calls ------------------------------------------------------------------
const MOST_ROOM = 10_000_000; // bytes that C can write to in one place
const encoder = new TextEncoder();

/** Calls a function of C with values of the program, and gives what comes back. */
export function callC(rt, { c, name, symbol }, given, loc) {
  const fail = (message) => { throw new PLError(message, loc); };
  const left = [...given], places = [];
  const args = c.params.map((p) => {
    const what = insideOf(p.ann, rt.decls);
    const isBytes = what.inner.name === 'Bytes';
    let place;
    if (p.way === 'Out' && isBytes) {
      const room = left.shift();
      if (room < 0) fail(`\`${p.name}\` for \`${name}\` cannot have room for ${room} bytes`);
      if (room > MOST_ROOM) fail(`\`${p.name}\` for \`${name}\` has room for ${room} bytes, and the simulator only has ${MOST_ROOM / 1_000_000} MB for that`);
      place = new Array(Number(room)).fill(0);
    } else if (p.way === 'Out') place = { value: { n: 0n, b: false, p: null }[what.letter] ?? 0 };
    else {
      const value = toC(left.shift(), what, `\`${p.name}\` for \`${name}\``, fail);
      if (!p.way) return value;
      place = isBytes ? [...value] : { value };
    }
    places.push(isBytes ? () => new Bytes(place) : () => fromC(place.value, what, name, rt, fail));
    return place;
  });
  const back = LIBRARIES[c.library][symbol][1].call({ rt, fail: (why) => fail(`\`${name}\` ${why}. In a real C library that can end the whole program`) }, ...args);
  const result = insideOf(c.ret, rt.decls);
  const all = [...(result.letter === 'v' ? [] : [fromC(back, result, name, rt, fail)]), ...places.map((read) => read())];
  return all.length > 1 ? tuple(all) : all[0];
}

function toC(value, { inner, around, isOption, isMissing, letter }, what, fail) {
  if (isMissing && (value === null || value === NONE)) return null;
  if (isOption) [value] = value.args;
  for (const _ of around) value = value.fields.get('value');
  if (letter === 'n') {
    const n = BigInt(plainNumber(value)), [least, most] = sizeLimits(inner.c ?? (inner.name === 'Int' ? 'I64' : inner.name));
    return n < least || n > most ? fail(`${what} is ${n}, which does not fit into ${inner.c ?? inner.name}`) : n;
  }
  // A whole number in the source fits a Float as well.
  if (letter === 'd') return Number(plainNumber(value));
  if (letter === 'f') return Math.fround(Number(plainNumber(value)));
  if (inner.name === 'Bytes') return value.data;
  if (inner.name === 'String' && value.includes('\0')) fail(`${what} has a \`\\0\` in it, which is the end of a text for C`);
  return value ?? fail(`${what} is NULL. If that can happen, it has to say so`);
}

function fromC(value, { inner, around, isOption, isMissing, isPointer, letter }, name, rt, fail) {
  if (letter === 'p' && value === null) return isOption ? NONE : isMissing || rt.cfg.nullSafety === 'classic_null' ? null : fail(`\`${name}\` gave NULL. If that can happen, it has to give ${rt.cfg.nullSafety === 'option' ? 'an Option' : 'a type with `?`'}`);
  let out = value;
  if (letter === 'n') {
    const size = inner.c ?? (inner.name === 'Int' ? 'I64' : inner.name), n = (size[0] === 'U' ? BigInt.asUintN : BigInt.asIntN)(Number(size.slice(1)), BigInt(value));
    out = inner.name === 'Int' ? smallest(n) : new Sized(inner.name, smallest(n));
  } else if (letter === 'd' || letter === 'f') out = float(letter === 'f' ? Math.fround(value) : value);
  else if (isPointer) value.type ??= shortName(inner.name);
  else if (letter === 'p') {
    out = new Bytes(upToEnd(value));
    if (inner.name === 'String') try { out = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(new Uint8Array(out.data)); } catch { fail(`\`${name}\` gave a text that is no UTF-8. If that can happen, it has to give Bytes`); }
  }
  for (const decl of [...around].reverse()) out = struct(decl.name, [['value', out]], decl.name);
  return isOption ? variant('Some', out) : out;
}

// ---- the libraries ------------------------------------------------------------
/** The bytes that a pointer leads to. */
const bytesAt = (p) => (typeof p === 'string' ? [...encoder.encode(p), 0] : Array.isArray(p) ? p : p.data);
const upToEnd = (p) => { const all = bytesAt(p), end = all.indexOf(0); return end === -1 ? all : all.slice(0, end); };
const pointer = (what) => ({ k: 'pointer', ...what });

/** Reads what C was given, or crashes the actor where C would read somewhere else. */
function memory(c, p) {
  if (p === null) return c.fail('got NULL');
  if (p.isGone) return c.fail('got something that was given back to C already');
  return bytesAt(p) ?? c.fail('got something else than bytes');
}
function text(c, p) { const all = memory(c, p); return all.includes(0) ? upToEnd(p) : c.fail('got bytes with no `\\0` at their end'); }
function fileAt(c, p) {
  if (!p?.file) return c.fail('got something else than a file');
  return p.isGone ? c.fail('got a file that is closed already') : p.file;
}
function split(x, exponent) {
  let e = 0;
  if (x === 0 || !Number.isFinite(x)) return x;
  while (Math.abs(x) >= 1) { x /= 2; e++; }
  while (Math.abs(x) < 0.5) { x *= 2; e--; }
  exponent.value = e;
  return x;
}

/** What each function takes and gives in C, where `>` is a place that it writes to, and what it does. `this` can crash the actor. */
const LIBRARIES = {
  'libm.so.6': {
    cos: ['d(d)', Math.cos], sin: ['d(d)', Math.sin], sqrt: ['d(d)', Math.sqrt], pow: ['d(d,d)', Math.pow],
    cosf: ['f(f)', Math.cos], sqrtf: ['f(f)', Math.sqrt],
    frexp: ['d(d,>n)', split],
  },
  'libc.so.6': {
    strlen: ['n(p)', function strlen(s) { return text(this, s).length; }],
    abs: ['n(n)', (n) => (n < 0n ? -n : n)],
    toupper: ['n(n)', (c) => (c >= 97n && c <= 122n ? c - 32n : c)],
    getpid: ['n()', () => 4021],
    clock_gettime: ['n(n,p)', function clock(_, time) {
      if (memory(this, time).length < 16) this.fail('writes 16 bytes, and there is less room');
      const now = BigInt(Math.floor(this.rt.began + this.rt.clock));
      [now / 1000n, (now % 1000n) * 1_000_000n].forEach((n, i) => { for (let b = 0; b < 8; b++) time[i * 8 + b] = Number((n >> BigInt(b * 8)) & 255n); });
      return 0;
    }],
    // Nobody but C could read what is in there, so only its size is kept.
    tmpfile: ['p()', () => pointer({ file: { size: 0 } })],
    fputs: ['n(p,p)', function fputs(s, to) { fileAt(this, to).size += text(this, s).length; return 1; }],
    ftell: ['n(p)', function ftell(file) { return fileAt(this, file).size; }],
    fclose: ['n(p)', function fclose(file) { fileAt(this, file); file.isGone = true; return 0; }],
    // There are no links here, so a path only has to be written in the shortest way.
    realpath: ['p(p,p)', function realpath(path, to) {
      if (to !== null) this.fail('only gives a new text in the simulator, so its second value has to be NULL');
      const parts = [];
      for (const part of new TextDecoder().decode(new Uint8Array(text(this, path))).split('/')) if (part === '..') parts.pop(); else if (part && part !== '.') parts.push(part);
      return pointer({ data: [...encoder.encode(`/${parts.join('/')}`), 0] });
    }],
    memcpy: ['p(p,p,n)', function memcpy(to, from, size) {
      const [room, all] = [memory(this, to), memory(this, from)];
      if (size < 0n || size > room.length) this.fail(`writes ${size} bytes, and there is room for ${room.length}`);
      if (size > all.length) this.fail(`reads ${size} bytes, and there are only ${all.length}`);
      for (let i = 0; i < Number(size); i++) room[i] = all[i];
      return to;
    }],
    free: ['v(p)', function free(p) { if (p === null) return; if (!p.data) this.fail('got something that is no memory of C'); memory(this, p); p.isGone = true; }],
  },
};
