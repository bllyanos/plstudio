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
const notedName = (x) => x.notes?.find((n) => n.of === NAME)?.args[0]?.value;
/** What a field is called in the text. */
export const fieldKey = (field, cfg) => notedName(field) ?? (cfg.fieldSpelling === 'same' ? field.name : spell(field.name, cfg.fieldSpelling));
export const shapeKey = (shape) => notedName(shape) ?? shortName(shape.name);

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
const put = (t, vars) => (!t ? t : vars.has(t.name) ? vars.get(t.name) : { ...t, args: (t.args ?? []).map((a) => put(a, vars)) });
const varsOf = (decl, t) => new Map((decl.typeParams ?? []).map((p, i) => [p.name, t.args?.[i]]));

/** Why data can never be read into a type, or null if it can. */
export function unreadable(type, decls, sizes, seen = new Set()) {
  const look = (t) => {
    if (!t) return 'something that is not known here';
    const said = typeToString(t);
    if (seen.has(said)) return null;
    seen.add(said);
    if (t.name === 'Map' && !['String', 'Int'].includes(t.args?.[0]?.name) && !sizes.has(t.args?.[0]?.name)) return `${said}, whose keys are neither texts nor whole numbers,`;
    if (HELD[t.name] || t.name === 'Tuple') return (t.args ?? []).length ? t.args.map(look).find(Boolean) ?? null : said;
    if (PLAIN.has(t.name) || sizes.has(t.name)) return null;
    const decl = decls.get(t.name);
    if (!decl) return said;
    const vars = varsOf(decl, t);
    return shapesIn(decl, decls).flatMap((s) => s.fields).map((f) => look(put(f.ann, vars))).find(Boolean) ?? null;
  };
  return look(type);
}

// ---- the text ---------------------------------------------------------------
/** The digits of a number, as they stand in the text. */
class Digits { constructor(text) { this.text = text; } }
class Unfit extends Error {}
const DEEPEST = 100;

function parse(text) {
  let i = 0;
  const wrong = (what) => { const above = text.slice(0, i).split('\n'); throw new Unfit(`line ${above.length}, column ${above.at(-1).length + 1}: expected ${what}, ${i < text.length ? `found ${JSON.stringify(String.fromCodePoint(text.codePointAt(i)))}` : 'but the text ends here'}`); };
  const space = () => { while (i < text.length && ' \t\r\n'.includes(text[i])) i++; };
  const take = (pattern) => { pattern.lastIndex = i; const m = pattern.exec(text)?.[0]; if (m !== undefined) i += m.length; return m; };
  const string = () => {
    const raw = take(/"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"/y);
    return raw === undefined ? wrong('a text that is written correctly') : JSON.parse(raw);
  };
  const several = (close, one) => {
    i++; space();
    if (text[i] === close) { i++; return; }
    for (;;) {
      one(); space();
      if (text[i] === close) { i++; return; }
      if (text[i] !== ',') wrong(`\`,\` or \`${close}\``);
      i++; space();
    }
  };
  const value = (depth) => {
    space();
    if (depth > DEEPEST) wrong(`no more than ${DEEPEST} levels`);
    if (text[i] === '"') return string();
    if (text[i] === '[') { const out = []; several(']', () => out.push(value(depth + 1))); return out; }
    if (text[i] === '{') {
      const out = new Map();
      several('}', () => { if (text[i] !== '"') wrong('a key in double quotes'); const key = string(); space(); if (text[i] !== ':') wrong('`:` after the key'); i++; out.set(key, value(depth + 1)); });
      return out;
    }
    const word = take(/true|false|null/y);
    if (word) return { true: true, false: false, null: null }[word];
    const digits = take(/-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y);
    return digits === undefined ? wrong('a value') : new Digits(digits);
  };
  const out = value(0);
  space();
  return i < text.length ? wrong('nothing more') : out;
}

/** Data in a few words. */
const seen = (d) => (d instanceof Digits ? d.text : Array.isArray(d) ? 'a list' : d instanceof Map ? 'an object' : typeof d === 'string' ? (d.length > 30 ? `a text that starts with ${JSON.stringify(d.slice(0, 30))}` : JSON.stringify(d)) : String(d));

/** `json.read`: a Result with a value of this type, or with what does not fit and where. */
export function* readJson(rt, text, type, loc) {
  try { return variant('Ok', yield* fit(rt, parse(text), type, '', loc)); } catch (e) {
    if (e instanceof Unfit) return variant('Err', e.message);
    throw e;
  }
}

function* fit(rt, d, t, path, loc) {
  const fail = (why) => { throw new Unfit(`${path ? `${path.replace(/^\./, '')}: ` : ''}${why}`); };
  const wanted = (what) => fail(`expected ${what}, got ${seen(d)}`);
  const isWhole = d instanceof Digits && !/[.eE]/.test(d.text);
  const [first, second] = t.args ?? [];
  switch (t.name) {
    case 'Unit': return d === null ? undefined : wanted('null');
    case 'String': return typeof d === 'string' ? d : wanted('a text');
    case 'Char': return typeof d === 'string' && [...d].length === 1 ? new Char(d) : wanted('a text with one character');
    case 'Bytes': return (typeof d === 'string' ? fromBase64(d) : null) ?? wanted('bytes in base64');
    case 'Bool': return typeof d === 'boolean' ? d : wanted('true or false');
    case 'Int': {
      if (!isWhole) return wanted('a whole number');
      const n = BigInt(d.text);
      return rt.cfg.intOverflow !== 'big' && BigInt.asIntN(64, n) !== n ? fail(`${n} does not fit in an Int, which has 64 bits`) : smallest(n);
    }
    case 'Float': { const n = d instanceof Digits ? Number(d.text) : null; return n === null ? wanted('a number') : Number.isFinite(n) ? float(n) : fail(`${d.text} does not fit in a Float`); }
    case 'Decimal': return d instanceof Digits ? parseDecimal(d.text) ?? wanted('a number without an exponent') : wanted('a number');
    case 'Option': return d === null ? NONE : variant('Some', yield* fit(rt, d, first, path, loc));
    case 'List': case 'Set': {
      if (!Array.isArray(d)) return wanted('a list');
      const out = [];
      for (const [i, x] of d.entries()) out.push(yield* fit(rt, x, first, `${path}[${i}]`, loc));
      return t.name === 'Set' ? setOf(out, rt.how) : out;
    }
    case 'Tuple': {
      if (!Array.isArray(d) || d.length !== t.args.length) return wanted(`a list of ${t.args.length}`);
      const out = [];
      for (const [i, x] of d.entries()) out.push(yield* fit(rt, x, t.args[i], `${path}[${i}]`, loc));
      return tuple(out);
    }
    case 'Map': {
      if (!(d instanceof Map)) return wanted('an object');
      const out = [];
      for (const [key, x] of d) {
        if (first.name !== 'String' && !/^-?\d+$/.test(key)) fail(`expected a whole number as a key, got ${JSON.stringify(key)}`);
        out.push([first.name === 'String' ? key : yield* fit(rt, new Digits(key), first, path, loc), yield* fit(rt, x, second, `${path}[${JSON.stringify(key)}]`, loc)]);
      }
      return dict(out, rt.how);
    }
    default:
  }
  if (rt.sizes.has(t.name)) {
    if (!isWhole) return wanted('a whole number');
    const [low, high] = sizeLimits(t.name), n = BigInt(d.text);
    return n < low || n > high ? fail(`${n} does not fit in ${t.name}, which goes from ${low} to ${high}`) : new Sized(t.name, smallest(n));
  }
  const decl = rt.decls.get(t.name);
  const vars = varsOf(decl, t);
  const shapes = shapesIn(decl, rt.decls);
  if (decl.distinct) return rt.construct(rt.globals.find(decl.name).value, [{ value: yield* fit(rt, d, put(shapes[0].fields[0].ann, vars), path, loc) }], loc);
  if (standsAlone(rt, decl)) return d instanceof Map ? yield* filled(shapes[0], d) : wanted(t.name);

  // Which shape it is stands in the data.
  const outer = rt.cfg.shapeTag === 'outer';
  let called = null, data = null;
  if (typeof d === 'string') called = d;
  else if (!(d instanceof Map)) return wanted(t.name);
  else if (outer) {
    if (d.size !== 1) return fail(`expected an object with one key, which says the shape of ${t.name}`);
    [[called, data]] = d;
    path += `.${called}`;
  } else {
    if (!d.has('type')) return fail(`\`type\` is missing, which says the shape of ${t.name}`);
    called = d.get('type');
    if (typeof called !== 'string') { path += '.type'; return fail(`expected the name of a shape, got ${seen(called)}`); }
    data = d;
  }
  const shape = shapes.find((s) => shapeKey(s) === called);
  if (!shape) return fail(`${JSON.stringify(called)} is no shape of ${t.name}, which has ${shapes.map(shapeKey).join(', ')}`);
  if (data === null && !shape.fields.length) return yield* filled(shape, new Map());
  if (!(data instanceof Map)) return fail(`expected an object with the fields of ${called}, got ${seen(data ?? d)}`);
  return yield* filled(shape, data, outer ? [] : ['type']);

  function* filled(s, all, known = []) {
    const keys = s.fields.map((f) => fieldKey(f, rt.cfg));
    const more = rt.cfg.extraField === 'error' && [...all.keys()].find((k) => !keys.includes(k) && !known.includes(k));
    if (typeof more === 'string') fail(`\`${more}\` is no field of ${s.name}`);
    const args = [];
    for (const [i, f] of s.fields.entries()) {
      const ann = put(f.ann, vars), key = keys[i];
      if (all.has(key)) args.push({ name: f.name, value: yield* fit(rt, all.get(key), ann, `${path}.${key}`, loc) });
      else if (rt.cfg.missingField === 'error' || (!f.default && ann.name !== 'Option')) fail(`\`${key}\` is missing`);
      else args.push({ name: f.name, value: f.default ? yield* rt.ev(f.default, rt.globals) : NONE });
    }
    return rt.construct(rt.globals.find(s.name).value, args, loc);
  }
}

// ---- writing ----------------------------------------------------------------
/** `json.write`: any value as text, on one line. */
export function writeJson(rt, value, loc) {
  const no = (what) => { throw new PLError(`${what} is no data, so it cannot be written`, loc); };
  const text = JSON.stringify;
  const object = (pairs) => `{${pairs.map(([k, v]) => `${text(k)}:${v}`).join(',')}}`;
  const write = (v) => {
    if (v === undefined || v === null) return 'null';
    if (typeof v === 'boolean' || isInt(v)) return String(v);
    if (typeof v === 'string') return text(v);
    if (v instanceof Float) return Number.isFinite(v.v) ? format(v) : no('a number without an end');
    if (v instanceof Sized) return String(v.v);
    if (v instanceof Decimal) return format(v);
    if (v instanceof Char) return text(v.v);
    if (v instanceof Bytes) return text(toBase64(v));
    if (v === INFINITY) return no('infinity');
    if (Array.isArray(v)) return `[${v.map(write).join(',')}]`;
    switch (v.k) {
      case 'table': return no('a table');
      case 'caller': return no('somebody who waits');
      case 'tuple': return `[${v.items.map(write).join(',')}]`;
      case 'set': return `[${[...v.entries.values()].map(write).join(',')}]`;
      case 'map': return object([...v.entries.values()].map(([k, x]) => [typeof k === 'string' ? k : format(k), write(x)]));
      case 'variant': return v.name === 'None' ? 'null' : v.name === 'Some' ? write(v.args[0]) : no('a Result');
      case 'struct': return struct(v);
      default: return no('this');
    }
  };
  const struct = (v) => {
    const decl = rt.decls.get(v.type);
    if (!decl) return object([...v.fields].map(([k, x]) => [k, write(x)]));
    const shape = shapesIn(decl, rt.decls).find((s) => s.name === (v.ctor ?? v.type));
    if (decl.distinct) return write(v.fields.get(shape.fields[0].name));
    const fields = shape.fields.map((f) => [fieldKey(f, rt.cfg), write(v.fields.get(f.name))]);
    if (standsAlone(rt, decl)) return object(fields);
    if (!fields.length) return text(shapeKey(shape));
    return rt.cfg.shapeTag === 'outer' ? object([[shapeKey(shape), object(fields)]]) : object([['type', text(shapeKey(shape))], ...fields]);
  };
  return write(value);
}
