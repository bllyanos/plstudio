import { PLError } from './errors.js';
import { typeToString } from './ast.js';
import { Bytes, Char, Decimal, Float, INFINITY, NONE, Sized, dict, float, format, isInt, parseDecimal, setOf, shortName, sizeLimits, smallest, tuple, variant } from './values.js';

/**
 * Data as text: values of a program written as JSON, and read right into a declared type.
 * What a field or a shape is called there can be noted with an annotation.
 */

const NAME = 'json.Name';
/** The annotations that come with the language. */
export const LIBRARY_NOTES = { [NAME]: { name: NAME, params: [{ name: 'value', ann: { name: 'String', args: [] } }] } };

/** A name in camelCase or snake_case, however it is written in the program. */
const spell = (name, how) => {
  const words = name.replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1_$2').toLowerCase().split(/[_-]+/).filter(Boolean);
  return how === 'snake' ? words.join('_') : words.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w)).join('');
};
const notedName = (x, as) => x.notes?.find((n) => n.of === `${as}.Name`)?.args[0]?.value;
/** Where data goes to or comes from: a format has names of its own, and the program itself has those that stand in its text. */
const PLAINLY = new Set(['plain', 'texts']);
/** What a field is called in the text. */
export const fieldKey = (field, cfg, as = 'json') => (PLAINLY.has(as) ? field.name : null) ?? notedName(field, as) ?? (cfg.fieldSpelling === 'same' ? field.name : spell(field.name, cfg.fieldSpelling));
export const shapeKey = (shape, as = 'json') => (PLAINLY.has(as) ? null : notedName(shape, as)) ?? shortName(shape.name);

/** Whether an expression is known without running anything. */
export function isWrittenOut(node) {
  switch (node?.type) {
    case 'Num': case 'Str': case 'Bool': case 'Char': case 'Bytes': case 'Null': return true;
    case 'Unary': return node.op === '-' && isWrittenOut(node.value);
    case 'List': return !node.rest && node.items.every(isWrittenOut);
    case 'Tuple': return node.items.every(isWrittenOut);
    case 'Map': return node.entries.every((e) => Object.values(e).every((x) => !x?.type || isWrittenOut(x)));
    case 'Ident': return /^\p{Lu}/u.test(node.name);
    case 'Call': return node.callee.type === 'Ident' && (/^\p{Lu}/u.test(node.callee.name) || node.callee.name === 'maps.from') && node.args.every(isWrittenOut);
    case 'Construct': return node.args.every((a) => isWrittenOut(a.value));
    default: return false;
  }
}

/** One struct, or a type with only that shape: nothing has to say which one it is. */
export const shapesIn = (decl, decls) => (decl.kind !== 'adt'
  ? [{ name: decl.name, notes: decl.notes, fields: decl.whole ?? decl.fields }]
  : decl.variants.map((v) => { const own = v.of && decls.get(v.name); return own ? { ...v, notes: own.notes, fields: shapesIn(own, decls)[0].fields } : v; }));
export const isSingle = (decl) => decl.kind !== 'adt' || (decl.variants.length === 1 && decl.variants[0].name === decl.name);
/** Such a type says which shape it is as well, if it is one of several of another type. */
const standsAlone = (rt, decl) => isSingle(decl) && !rt.within.has(decl.name);

const HELD = { Option: 1, List: 1, Set: 1, Map: 2 };
const PLAIN = new Set(['Unit', 'Int', 'Float', 'Decimal', 'String', 'Char', 'Bool', 'Bytes']);

/** Bytes as a text in base64, which is how they stand in data. */
export const toBase64 = (bytes) => btoa(bytes.data.map((c) => String.fromCharCode(c)).join(''));
export function fromBase64(text) {
  try {
    const out = new Bytes([...atob(text)].map((c) => c.charCodeAt(0)));
    return toBase64(out) === text ? out : null;
  } catch { return null; }
}
export const put = (t, vars) => (!t ? t : vars.has(t.name) ? vars.get(t.name) : { ...t, args: (t.args ?? []).map((a) => put(a, vars)) });
export const varsOf = (decl, t) => new Map((decl.typeParams ?? []).map((p, i) => [p.name, t.args?.[i]]));

/** What a type is that only has a name of its own. */
export const plainOf = (t, decls) => { const decl = decls.get(t?.name); return decl?.distinct ? plainOf(decl.variants[0].fields[0].ann, decls) : t; };

/**
 * Whether a field tells what is missing from what is null, as an Option of an Option does in JSON and YAML: `None` is not
 * there at all, and `Some(None)` is null. That needs a design where a field can be missing.
 */
const tellsMissing = (rt, t, as) => {
  const within = (x) => { const own = plainOf(x, rt.decls); return own?.name === 'Option' ? own.args?.[0] : undefined; };
  return (as === 'json' || as === 'yaml') && rt.cfg.missingField !== 'error' && plainOf(within(t), rt.decls)?.name === 'Option';
};

/** Why data can never be read into a type, or null if it can. */
export function unreadable(type, decls, sizes, seen = new Set()) {
  const look = (t) => {
    if (!t) return 'something that is not known here';
    const said = typeToString(t);
    if (seen.has(said)) return null;
    seen.add(said);
    const key = t.name === 'Map' ? plainOf(t.args?.[0], decls)?.name : null;
    if (t.name === 'Map' && !['String', 'Int'].includes(key) && !sizes.has(key)) return `${said}, whose keys are neither strings nor integers,`;
    if (HELD[t.name] || t.name === 'Tuple') return (t.args ?? []).length ? t.args.map(look).find(Boolean) ?? null : said;
    if (PLAIN.has(t.name) || sizes.has(t.name)) return null;
    const decl = decls.get(t.name);
    if (!decl || decl.fromC) return said;
    const vars = varsOf(decl, t);
    return shapesIn(decl, decls).flatMap((s) => s.fields).map((f) => look(put(f.ann, vars))).find(Boolean) ?? null;
  };
  return look(type);
}

// ---- the text ---------------------------------------------------------------
/** The digits of a number, as they stand in the text. */
export class Digits { constructor(text) { this.text = text; } }
/** What does not fit, all of it: where, and why. */
class Unfit extends Error {
  constructor(all) { super(all[0].path ? `${all[0].path.replace(/^\./, '')}: ${all[0].why}` : all[0].why); this.all = all; }
}
const DEEPEST = 128;
export const TOO_DEEP = `this goes deeper than ${DEEPEST} levels`;
export const tooBig = (digits) => `${digits} does not fit in an Int, which has 64 bits`;
const fitsInt = (n) => BigInt.asIntN(64, n) === n;
const isWhole = (digits) => !/[.eE]/.test(digits);
/** A mistake at a position of a text. */
export function wrongAt(text, at, why) {
  const above = text.slice(0, at).split('\n');
  return new Unfit([{ path: '', why: `line ${above.length}, column ${[...above.at(-1)].length + 1}: ${why}` }]);
}

/** Without `checksNumbers`, what a number has to be is only known when it is read into a type. */
export function parseJson(text, checksNumbers = false) {
  let i = text.startsWith('\ufeff') ? 1 : 0;
  const bad = (why, at = i) => { throw wrongAt(text, at, why); };
  const wanted = (what) => bad(`expected ${what}, ${i < text.length ? `got \`${JSON.stringify(String.fromCodePoint(text.codePointAt(i))).slice(1, -1)}\`` : 'but the text ends here'}`);
  const space = () => { while (i < text.length && ' \t\r\n'.includes(text[i])) i++; };
  const string = () => {
    const open = i++;
    let out = '';
    for (;;) {
      const from = i;
      while (i < text.length && text[i] !== '"' && text[i] !== '\\' && text[i] >= ' ') i++;
      out += text.slice(from, i);
      if (i >= text.length) bad('this text has no closing quote', open);
      if (text[i] === '"') { i++; return out; }
      if (text[i] !== '\\') bad('a line break or another control character in a string is written with a backslash, like `\\n`');
      const plain = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }[text[i + 1]];
      if (plain) { out += plain; i += 2; continue; }
      if (text[i + 1] !== 'u') bad('a backslash stands before one of " \\ / b f n r t u');
      const found = /^\\u(?:d[89ab][\da-f]{2}\\ud[c-f][\da-f]{2}|(?!d[89a-f])[\da-f]{4})/i.exec(text.slice(i, i + 12))?.[0];
      if (!found) bad('`\\u` needs the four digits of a character, or two of them for one above ffff');
      out += JSON.parse(`"${found}"`);
      i += found.length;
    }
  };
  const digits = () => { if (!/\d/.test(text[i] ?? '')) wanted('a digit'); while (/\d/.test(text[i] ?? '')) i++; };
  const number = () => {
    const start = i;
    if (text[i] === '-') i++;
    const first = i;
    digits();
    if (text[first] === '0' && i > first + 1) bad('a number does not start with 0', first);
    if (text[i] === '.') { i++; digits(); }
    if (text[i] === 'e' || text[i] === 'E') { i++; if (text[i] === '+' || text[i] === '-') i++; digits(); }
    const out = text.slice(start, i);
    if (checksNumbers && isWhole(out) && !fitsInt(BigInt(out))) bad(tooBig(out), start);
    if (checksNumbers && !Number.isFinite(Number(out))) bad(`${out} does not fit in a Float`, start);
    return new Digits(out);
  };
  const several = (close, one) => {
    i++;
    for (let first = true; ; first = false) {
      space();
      if (text[i] === close) { i++; return; }
      if (!first) {
        if (text[i] !== ',') wanted(`\`,\` or \`${close}\``);
        i++; space();
        if (text[i] === close) bad('there is a comma too many before this');
      }
      one();
    }
  };
  const value = (depth) => {
    space();
    if (text[i] === '"') return string();
    if (text[i] === '[' || text[i] === '{') {
      if (depth === DEEPEST) bad(TOO_DEEP);
      if (text[i] === '[') { const out = []; several(']', () => out.push(value(depth + 1))); return out; }
      const out = new Map();
      several('}', () => { if (text[i] !== '"') wanted('a key in double quotes'); const key = string(); space(); if (text[i] !== ':') wanted('`:`'); i++; out.set(key, value(depth + 1)); });
      return out;
    }
    for (const [word, v] of [['null', null], ['true', true], ['false', false]]) if (text.startsWith(word, i)) { i += word.length; return v; }
    return /[-\d]/.test(text[i] ?? '') ? number() : wanted('a value');
  };
  const out = value(0);
  space();
  return i < text.length ? bad('nothing more can stand here') : out;
}

/** Data in a few words. */
const seen = (d) => (d instanceof Digits ? d.text : Array.isArray(d) ? 'a list' : d instanceof Map ? 'an object' : typeof d === 'string' ? (d.length > 30 ? `a string that starts with ${JSON.stringify(d.slice(0, 30))}` : JSON.stringify(d)) : String(d));

/** What `make` gives as a Result, where everything that does not fit goes through `say`. */
export function* asResult(make, say = (e) => e.message) {
  try { return variant('Ok', yield* make()); } catch (e) {
    if (e instanceof Unfit) return variant('Err', say(e));
    throw e;
  }
}
/** `json.read`: a Result with a value of this type, or with what does not fit and where. */
export const readJson = (rt, text, type, loc) => asResult(() => fit(rt, parseJson(text), type, '', loc));
/** The same with all that does not fit, for `problem(path, why)`. */
export const problemsOf = (e, problem) => e.all.map((x) => problem((x.missing ? `${x.path}.${x.missing}` : x.path).replace(/^\./, ''), x.missing ? 'is missing' : x.why));

/** Whether this is the type of the library that holds any data. */
export const isTree = (decl) => decl?.inLibrary && shortName(decl.name) === 'Json';
/** Data as a value of the type `Json`. */
export function treeOf(rt, d, loc) {
  const make = (name, ...args) => rt.construct(rt.ofLibrary('json', name), args.map((value) => ({ value })), loc);
  if (d === null) return make('Null');
  if (typeof d === 'boolean') return make('Flag', d);
  if (typeof d === 'string') return make('Text', d);
  if (Array.isArray(d)) return make('Array', d.map((x) => treeOf(rt, x, loc)));
  if (d instanceof Map) return make('Object', dict([...d].map(([k, x]) => [k, treeOf(rt, x, loc)]), rt.how));
  if (d.text.includes('n')) return make('Number', float(NOT_FINITE[d.text]));
  if (!isWhole(d.text)) return Number.isFinite(Number(d.text)) ? make('Number', float(Number(d.text))) : unfit(`${d.text} does not fit in a Float`);
  return fitsInt(BigInt(d.text)) ? make('Whole', smallest(BigInt(d.text))) : unfit(tooBig(d.text));
}
const unfit = (why, path = '') => { throw new Unfit([{ path, why }]); };

/** Goes on after something that does not fit, so that all of it is known in the end. */
function* everyOne(items, one) {
  const out = [], wrong = [];
  for (const [i, x] of items) {
    try { out.push(yield* one(x, i)); } catch (e) {
      if (!(e instanceof Unfit)) throw e;
      wrong.push(...e.all);
    }
  }
  if (wrong.length) throw new Unfit(wrong);
  return out;
}

/** Data as a value of a type. `as` says whose names the fields have; as `texts`, numbers can be written as a text. */
export function* fit(rt, d, t, path, loc, as = 'json') {
  if ((as === 'texts' || as === 'csv') && typeof d === 'string') {
    const isNumber = ['Int', 'Float', 'Decimal'].includes(t.name) || rt.sizes.has(t.name);
    if (isNumber && /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(d)) d = new Digits(d);
    else if (t.name === 'Bool' && (d === 'true' || d === 'false')) d = d === 'true';
  }
  const fail = (why) => unfit(why, path);
  const wanted = (what) => fail(`expected ${what}, got ${seen(d)}`);
  const isInt = d instanceof Digits && isWhole(d.text) && !d.text.includes('n');
  const [first, second] = t.args ?? [];
  switch (t.name) {
    case 'Unit': return d === null ? undefined : wanted('null');
    case 'String': return typeof d === 'string' ? d : wanted('a string');
    case 'Char': return typeof d === 'string' && [...d].length === 1 ? new Char(d) : wanted('a string with one character');
    case 'Bytes': return (typeof d === 'string' ? fromBase64(d) : null) ?? wanted('bytes in base64');
    case 'Bool': return typeof d === 'boolean' ? d : wanted('true or false');
    case 'Int': {
      if (!isInt) return wanted('an integer');
      const n = BigInt(d.text);
      return rt.cfg.intOverflow !== 'big' && !fitsInt(n) ? fail(tooBig(n)) : smallest(n);
    }
    case 'Float': { const n = d instanceof Digits ? NOT_FINITE[d.text] ?? Number(d.text) : null; return n === null ? wanted('a number') : Number.isFinite(n) || d.text in NOT_FINITE ? float(n) : fail(`${d.text} does not fit in a Float`); }
    case 'Decimal': return d instanceof Digits ? parseDecimal(d.text) ?? wanted('a number without an exponent') : wanted('a number');
    case 'Option': return d === null ? NONE : variant('Some', yield* fit(rt, d, first, path, loc, as));
    case 'List': case 'Set': {
      if (!Array.isArray(d)) return wanted('a list');
      const out = yield* everyOne(d.entries(), (x, i) => fit(rt, x, first, `${path}[${i}]`, loc, as));
      return t.name === 'Set' ? setOf(out, rt.how) : out;
    }
    case 'Tuple': {
      if (!Array.isArray(d) || d.length !== t.args.length) return wanted(`a list of ${t.args.length}`);
      return tuple(yield* everyOne(d.entries(), (x, i) => fit(rt, x, t.args[i], `${path}[${i}]`, loc, as)));
    }
    case 'Map': {
      if (!(d instanceof Map)) return wanted('an object');
      return dict(yield* everyOne([...d].entries(), function* ([key, x]) {
        const isText = plainOf(first, rt.decls).name === 'String';
        if (!isText && !/^-?\d+$/.test(key)) fail(`expected an integer as a key, got ${JSON.stringify(key)}`);
        return [yield* fit(rt, isText ? key : new Digits(key), first, path, loc), yield* fit(rt, x, second, `${path}[${seen(key)}]`, loc, as)];
      }), rt.how);
    }
    default:
  }
  if (rt.sizes.has(t.name)) {
    if (!isInt) return wanted('an integer');
    const [low, high] = sizeLimits(t.name), n = BigInt(d.text);
    return n < low || n > high ? fail(`${n} does not fit in ${t.name}, which goes from ${low} to ${high}`) : new Sized(t.name, smallest(n));
  }
  const decl = rt.decls.get(t.name);
  if (isTree(decl)) { try { return treeOf(rt, d, loc); } catch (e) { return e instanceof Unfit ? fail(e.all[0].why) : (() => { throw e; })(); } }
  const vars = varsOf(decl, t);
  const shapes = shapesIn(decl, rt.decls);
  if (decl.distinct) return rt.construct(rt.globals.find(decl.name).value, [{ value: yield* fit(rt, d, put(shapes[0].fields[0].ann, vars), path, loc, as) }], loc);
  if (standsAlone(rt, decl)) return d instanceof Map ? yield* filled(shapes[0], d) : wanted(shortName(t.name));

  // Which shape it is stands in the data.
  const outer = rt.cfg.shapeTag === 'outer';
  let called = null, data = null;
  if (typeof d === 'string') called = d;
  else if (!(d instanceof Map)) return wanted(shortName(t.name));
  else if (outer) {
    if (d.size !== 1) return fail(`expected an object with one key, which says the variant of ${shortName(t.name)}`);
    [[called, data]] = d;
    path += `.${called}`;
  } else {
    if (!d.has('type')) return fail(`\`type\` is missing, which says the variant of ${shortName(t.name)}`);
    called = d.get('type');
    if (typeof called !== 'string') { path += '.type'; return fail(`expected the name of a variant, got ${seen(called)}`); }
    data = d;
  }
  const shape = shapes.find((s) => shapeKey(s, as) === called);
  if (!shape) return fail(`${JSON.stringify(called)} is no variant of ${shortName(t.name)}, which has ${shapes.map((s) => shapeKey(s, as)).join(', ')}`);
  if (data === null && !shape.fields.length) return yield* filled(shape, new Map());
  if (!(data instanceof Map)) return fail(`expected an object with the fields of ${called}, got ${seen(data ?? d)}`);
  return yield* filled(shape, data, outer ? [] : ['type']);

  function* filled(s, all, known = []) {
    const keys = s.fields.map((f) => fieldKey(f, rt.cfg, as));
    const more = rt.cfg.extraField === 'error' && [...all.keys()].find((k) => !keys.includes(k) && !known.includes(k));
    if (typeof more === 'string') fail(`\`${more}\` is no field of ${s.name}`);
    const args = yield* everyOne(s.fields.entries(), function* (f, i) {
      const ann = put(f.ann, vars), key = keys[i];
      if (all.has(key)) return { name: f.name, value: all.get(key) === null && tellsMissing(rt, ann, as) ? yield* justNull(ann) : yield* fit(rt, all.get(key), ann, `${path}.${key}`, loc, as) };
      if (rt.cfg.missingField === 'error' || (!f.default && ann.name !== 'Option')) throw new Unfit([{ path, why: `\`${key}\` is missing`, missing: key }]);
      return { name: f.name, value: f.default ? yield* rt.ev(f.default, rt.globals) : NONE };
    });
    return rt.construct(rt.globals.find(s.name).value, args, loc);
  }
  /** `Some(None)`, which can be in types that only have a name of their own. */
  function* justNull(of) {
    const own = rt.decls.get(of.name);
    if (!own?.distinct) return variant('Some', yield* fit(rt, null, of.args[0], path, loc, as));
    return rt.construct(rt.globals.find(own.name).value, [{ value: yield* justNull(put(own.variants[0].fields[0].ann, varsOf(own, of))) }], loc);
  }
}

// ---- writing ----------------------------------------------------------------
/** Numbers that have no digits. Only YAML has a way to write them. */
const NOT_FINITE = { nan: NaN, inf: Infinity, '-inf': -Infinity };

/** Any value as data: a Map, a list, a text, `Digits`, true, false or null. The type is only needed for what stands in type parameters. */
export function dataOf(rt, value, loc, as = 'json', type = undefined) {
  const no = (what) => { throw new PLError(`${what} is no data, so it cannot be written`, loc); };
  const look = (v, depth, t) => {
    if (depth > DEEPEST) throw new PLError(TOO_DEEP, loc);
    const inner = (x, i = 0) => look(x, depth + 1, t?.args?.[i]);
    if (v === undefined || v === null) return null;
    if (typeof v === 'boolean' || typeof v === 'string') return v;
    if (isInt(v)) return new Digits(String(v));
    if (v instanceof Float) return new Digits(Number.isFinite(v.v) ? format(v) : Number.isNaN(v.v) ? 'nan' : v.v > 0 ? 'inf' : '-inf');
    if (v instanceof Sized) return new Digits(String(v.v));
    if (v instanceof Decimal) return new Digits(format(v));
    if (v instanceof Char) return v.v;
    if (v instanceof Bytes) return toBase64(v);
    if (v === INFINITY) return no('infinity');
    if (Array.isArray(v)) return v.map((x) => inner(x));
    switch (v.k) {
      case 'table': return no('a table');
      case 'caller': return no('somebody who waits');
      case 'tuple': return v.items.map(inner);
      case 'set': return [...v.entries.values()].map((x) => inner(x));
      case 'map': return new Map([...v.entries.values()].map(([k, x]) => { const key = look(k, depth); return [typeof key === 'string' ? key : key?.text ?? format(k), inner(x, 1)]; }));
      case 'variant': return v.name === 'None' ? null : v.name === 'Some' ? inner(v.args[0]) : no('a Result');
      case 'struct': return struct(v, depth, t);
      default: return no('this');
    }
  };
  const struct = (v, depth, t) => {
    const decl = rt.decls.get(v.type);
    if (!decl) return new Map([...v.fields].map(([k, x]) => [k, look(x, depth + 1)]));
    // What stands in a Json is no level of its own.
    if (isTree(decl)) return v.fields.size ? look([...v.fields.values()][0], depth) : null;
    const shape = shapesIn(decl, rt.decls).find((s) => s.name === (v.ctor ?? v.type));
    const vars = varsOf(decl, t?.name === decl.name ? t : {});
    if (decl.distinct) return look(v.fields.get(shape.fields[0].name), depth, put(shape.fields[0].ann, vars));
    const fields = shape.fields.flatMap((f) => {
      const ann = put(f.ann, vars), x = v.fields.get(f.name);
      return isNothing(x) && tellsMissing(rt, ann, as) ? [] : [[fieldKey(f, rt.cfg, as), look(x, depth + 1, ann)]];
    });
    if (standsAlone(rt, decl)) return new Map(fields);
    if (!shape.fields.length) return shapeKey(shape, as);
    return new Map(rt.cfg.shapeTag === 'outer' ? [[shapeKey(shape, as), new Map(fields)]] : [['type', shapeKey(shape, as)], ...fields]);
  };
  const isNothing = (v) => (v?.k === 'struct' && rt.decls.get(v.type)?.distinct ? isNothing([...v.fields.values()][0]) : v?.k === 'variant' && v.name === 'None');
  return look(value, 0, type);
}

/** Data as JSON, on one line or with an indentation. */
export function jsonText(d, isPretty, loc) {
  const several = (open, items, close, edge) => (!items.length ? open + close
    : isPretty ? `${open}\n${items.map((x) => `${edge}  ${x}`).join(',\n')}\n${edge}${close}` : `${open}${items.join(',')}${close}`);
  const write = (x, edge) => {
    if (x instanceof Digits) { if (x.text in NOT_FINITE) throw new PLError(`JSON has no way to write the number ${format(float(NOT_FINITE[x.text]))}`, loc); return x.text; }
    if (Array.isArray(x)) return several('[', x.map((y) => write(y, `${edge}  `)), ']', edge);
    if (x instanceof Map) return several('{', [...x].map(([k, y]) => `${JSON.stringify(k)}:${isPretty ? ' ' : ''}${write(y, `${edge}  `)}`), '}', edge);
    return JSON.stringify(x);
  };
  return write(d, '');
}
/** `json.write`: any value as text, on one line. */
export const writeJson = (rt, value, loc, type) => jsonText(dataOf(rt, value, loc, 'json', type), false, loc);
