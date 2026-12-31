/**
 * Runtime values and how they print. Unit is `undefined`, the null literal is `null`.
 * Whole numbers are JS numbers while those are exact, and BigInt beyond that. Everything
 * with a decimal point is a Float, so 2.0 and 2 stay different types.
 */
export class Float {
  constructor(v) { this.k = 'float'; this.v = v; }
}
export const float = (v) => new Float(v);
/** A whole number that always has the same size, like a U8. */
export class Sized {
  constructor(type, v) { this.k = 'sized'; this.type = type; this.v = v; }
}
/** An exact decimal number: `n` without its last `scale` digits stands before the point. */
export class Decimal {
  constructor(n, scale) { this.k = 'decimal'; this.n = n; this.scale = scale; }
}
export class Char {
  constructor(v) { this.k = 'char'; this.v = v; }
}
export class Bytes {
  constructor(data) { this.k = 'bytes'; this.data = data; }
}
export const isInt = (v) => typeof v === 'number' || typeof v === 'bigint';
export const isWhole = (v) => isInt(v) || v instanceof Sized;
export const isNumeric = (v) => isWhole(v) || v instanceof Float;
/** For comparing and for JS functions, where the difference does not matter. */
export const plainNumber = (v) => (v instanceof Float || v instanceof Sized ? v.v : v);
/** The smallest and the largest number of a type like I16. */
export function sizeLimits(type) {
  const bits = BigInt(type.slice(1));
  return type[0] === 'U' ? [0n, (1n << bits) - 1n] : [-(1n << (bits - 1n)), (1n << (bits - 1n)) - 1n];
}
export const smallest = (n) => (n >= Number.MIN_SAFE_INTEGER && n <= Number.MAX_SAFE_INTEGER ? Number(n) : n);

/** Digits a division of decimals is worked out to. */
const DIGITS = 28;
export function parseDecimal(text) {
  const m = /^\s*([+-]?)(\d+)(?:\.(\d+))?\s*$/.exec(text);
  return m ? new Decimal(BigInt(`${m[1]}${m[2]}${m[3] ?? ''}`), (m[3] ?? '').length) : null;
}
const aligned = (a, b) => { const scale = Math.max(a.scale, b.scale); return [a.n * 10n ** BigInt(scale - a.scale), b.n * 10n ** BigInt(scale - b.scale), scale]; };
const trimmed = (n, scale) => { let [m, s] = [n, scale]; while (s > 0 && m % 10n === 0n) { m /= 10n; s--; } return new Decimal(m, s); };
/** Exact, except for a division that never ends. `floor` says what `%` does below zero. */
export function decimalMath(op, a, b, floor) {
  if (op === '*') return new Decimal(a.n * b.n, a.scale + b.scale);
  const [x, y, scale] = aligned(a, b);
  if (op === '+') return new Decimal(x + y, scale);
  if (op === '-') return new Decimal(x - y, scale);
  if (op === '%') { const rest = x % y; return new Decimal(floor && rest !== 0n && (rest < 0n) !== (y < 0n) ? rest + y : rest, scale); }
  return trimmed((x * 10n ** BigInt(DIGITS)) / y, DIGITS);
}
export const compareDecimals = (a, b) => { const [x, y] = aligned(a, b); return x < y ? -1 : x > y ? 1 : 0; };
export const toDecimal = (v) => (v instanceof Decimal ? v : new Decimal(BigInt(plainNumber(v)), 0));
function formatDecimal({ n, scale }) {
  const digits = String(n < 0n ? -n : n).padStart(scale + 1, '0');
  return `${n < 0n ? '-' : ''}${scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits}`;
}
/** As it is written in a program. */
export const printBytes = (data) => `b"${[...data].map((n) => ({ 9: '\\t', 10: '\\n', 13: '\\r', 34: '\\"', 92: '\\\\' }[n] ?? (n >= 32 && n < 127 ? String.fromCharCode(n) : `\\x${n.toString(16).padStart(2, '0')}`))).join('')}"`;
export const printChar = (v) => `'${v === "'" || v === '\\' ? `\\${v}` : v === '\n' ? '\\n' : v === '\t' ? '\\t' : v}'`;
const formatFloat = (v) => (Number.isInteger(v) && Math.abs(v) < 1e21 ? v.toFixed(1) : String(v).replace('Infinity', 'inf').replace('NaN', 'nan'));

/** A type or a shape without its module, which only stands there if another module has one with the same name. */
export const shortName = (name) => name.slice(name.lastIndexOf('.') + 1);

export const NONE = Object.freeze({ k: 'variant', name: 'None', args: [] });
export const variant = (name, ...args) => ({ k: 'variant', name, args });
/** `Ok()`, in a language where that is how it is written. */
export const nothingWrong = () => ({ ...variant('Ok', undefined), bare: true });
export const tuple = (items) => ({ k: 'tuple', items });
export const struct = (type, entries, ctor = null) => ({ k: 'struct', type, ctor, fields: new Map(entries), freed: false });
const ids = new WeakMap();
let lastId = 0;
const idOf = (v) => { if (!ids.has(v)) ids.set(v, ++lastId); return ids.get(v); };

/**
 * A text that is the same for two values exactly if they are equal, so maps and sets find them quickly.
 * `how` has the two things languages disagree on: `strict` keeps Int and Float apart, and with
 * `identity` a value of a declared type only equals itself.
 */
export function keyOf(v, how = {}) {
  const all = (list) => list.map((x) => keyOf(x, how)).join(',');
  if (isNumeric(v)) { const n = plainNumber(v); return `${how.strict ? `${typeName(v)} ` : ''}${typeof n === 'number' && Number.isInteger(n) ? BigInt(n) : n}`; }
  if (typeof v === 'string') return JSON.stringify(v);
  if (!v || typeof v !== 'object') return String(v);
  if (v.k === 'decimal') { const { n, scale } = trimmed(v.n, v.scale); return scale || how.strict ? `d${n}/${scale}` : `${n}`; }
  if (Array.isArray(v)) return `[${all(v)}]`;
  if (v.k === 'tuple') return `(${all(v.items)})`;
  if (v.k === 'variant') return `${v.name}(${all(v.args)})`;
  if (v.k === 'map') return `{${[...v.entries].map(([key, [, x]]) => `${key}:${keyOf(x, how)}`).sort().join(',')}}`;
  if (v.k === 'set') return `set{${[...v.entries.keys()].sort().join(',')}}`;
  if (v.k === 'struct' && !(how.identity && v.own)) return `${v.type}.${v.ctor ?? ''}(${all([...v.fields.values()])})`;
  if (v.k === 'bytes' || v.k === 'char' || v.k === 'address') return format(v, 'null', true);
  return `#${idOf(v.k === 'table' ? v.entries : v.k === 'caller' ? v.item : v)}`;
}
export const dict = (entries, how) => ({ k: 'map', entries: new Map(entries.map(([key, value]) => [keyOf(key, how), [key, value]])) });
export const setOf = (items, how) => { const entries = new Map(); for (const x of items) { const key = keyOf(x, how); if (!entries.has(key)) entries.set(key, x); } return { k: 'set', entries }; };
export const errorValue = (message) => struct('Error', [['message', message]]);

/** A time that never ends. It is no number, so nothing can be calculated with it. */
export const INFINITY = { k: 'infinity' };

export function typeName(v) {
  if (v === undefined) return 'Unit';
  if (v === null) return 'null';
  if (isInt(v)) return 'Int';
  if (typeof v === 'string') return 'String';
  if (typeof v === 'boolean') return 'Bool';
  if (Array.isArray(v)) return 'List';
  if (v.k === 'variant') return v.name === 'Ok' || v.name === 'Err' ? 'Result' : v.name === 'Some' || v.name === 'None' ? 'Option' : v.name;
  if (v.k === 'struct' || v.k === 'sized' || v.k === 'pointer') return v.type;
  return { decimal: 'Decimal', char: 'Char', bytes: 'Bytes', set: 'Set', fn: 'Function', native: 'Function', type: 'Type', tuple: 'Tuple', future: 'Future', channel: 'Channel', task: 'Pid', ref: 'Ref', actor: 'Actor', float: 'Float', map: 'Map', file: 'File', address: 'Address', infinity: 'Infinity', work: 'Task', caller: 'Caller', table: v.looks ? 'View' : 'Table' }[v.k] ?? 'Value';
}

export function format(v, nil = 'null', nested = false, depth = 0) {
  if (depth > 12) return '...';
  const inner = (x) => format(x, nil, true, depth + 1);
  if (v === undefined) return '()';
  if (v === null) return nil;
  if (typeof v === 'string') return nested ? JSON.stringify(v) : v;
  if (typeof v !== 'object') return String(v);
  if (v.k === 'infinity') return 'infinity';
  if (v.k === 'work') return '<Task>';
  if (v.k === 'table') return '<Table>';
  if (v.k === 'caller') return '<Caller>';
  if (v.k === 'float') return formatFloat(v.v);
  if (v.k === 'sized') return String(v.v);
  if (v.k === 'decimal') return formatDecimal(v);
  if (v.k === 'char') return nested ? printChar(v.v) : v.v;
  if (v.k === 'bytes') return printBytes(v.data);
  if (v.k === 'set') return `set([${[...v.entries.values()].map(inner).join(', ')}])`;
  if (v.k === 'address') return `${v.registry}(${JSON.stringify(v.name)})`;
  if (v.k === 'map') return `{${[...v.entries.values()].map(([key, x]) => `${inner(key)}: ${inner(x)}`).join(', ')}}`;
  if (Array.isArray(v)) return `[${v.map(inner).join(', ')}]`;
  if (v.k === 'tuple') return `(${v.items.map(inner).join(', ')})`;
  if (v.k === 'variant' && v.bare) return `${v.name}()`;
  if (v.k === 'variant') return v.args.length ? `${v.name}(${v.args.map(inner).join(', ')})` : v.name;
  if (v.k === 'struct') {
    if (v.type === 'Error') return nested ? `Error(${inner(v.fields.get('message'))})` : format(v.fields.get('message'), nil);
    if (v.ctor && !v.fields.size) return shortName(v.ctor);
    if (v.ctor) return `${shortName(v.ctor)}(${[...v.fields.values()].map(inner).join(', ')})`;
    return `${shortName(v.type)} { ${[...v.fields].map(([k, x]) => `${k}: ${inner(x)}`).join(', ')} }`;
  }
  return `<${typeName(v)}${v.name ? ` ${v.name}` : ''}>`;
}

const WIDEST = 80;

/** What a value is made of: what stands before and after its parts, and each part with its name. Null if it has none. */
function partsOf(v, braces) {
  if (!v || typeof v !== 'object') return null;
  if (Array.isArray(v)) return ['[', v.map((x) => ['', x]), ']'];
  if (v.k === 'tuple') return ['(', v.items.map((x) => ['', x]), ')'];
  if (v.k === 'set') return ['set([', [...v.entries.values()].map((x) => ['', x]), '])'];
  if (v.k === 'map') return ['{', [...v.entries.values()].map(([key, x]) => [`${format(key, 'null', true)}: `, x]), '}'];
  if (v.k === 'variant') return v.args.length && !v.bare ? [`${v.name}(`, v.args.map((x) => ['', x]), ')'] : null;
  if (v.k === 'struct' && v.type !== 'Error') {
    const name = shortName(v.ctor ?? v.type);
    const parts = [...v.fields].map(([key, x]) => [`${key}: `, x]);
    if (!parts.length) return [name, [], ''];
    if (v.ctor === v.type && parts.length === 1 && v.fields.has('value')) return [`${name}(`, [['', v.fields.get('value')]], ')']; // a newtype
    return braces ? [`${name} { `, parts, ' }'] : [`${name}(`, parts, ')'];
  }
  return null;
}

/** A value with the names of its fields and with quotes around text. What is too wide for a line gets one for each part, but numbers and texts in a list share lines. */
export function inspect(v, { nil = 'null', braces = false } = {}, before = 0, indent = 0, depth = 0) {
  if (depth > 40) return '...';
  const how = { nil, braces };
  const found = partsOf(v, braces);
  if (!found) return format(v, nil, true);
  const [open, parts, close] = found;
  const flat = (x, d) => {
    const own = d > 40 ? null : partsOf(x, braces);
    return own ? own[0] + own[1].map(([name, y]) => name + flat(y, d + 1)).join(', ') + own[2] : d > 40 ? '...' : format(x, nil, true);
  };
  const line = flat(v, depth);
  if (!parts.length || before + [...line].length <= WIDEST) return line;
  const space = ' '.repeat(indent + 2);
  if (parts.every(([name, x]) => !name && !partsOf(x, braces))) {
    const lines = [''];
    parts.forEach(([, x], i) => {
      const item = format(x, nil, true) + (i < parts.length - 1 ? ',' : '');
      const last = lines.at(-1);
      if (last && indent + 3 + [...last].length + [...item].length > WIDEST) lines.push(item);
      else lines[lines.length - 1] = last ? `${last} ${item}` : item;
    });
    return `${open.trimEnd()}\n${lines.map((l) => space + l).join('\n')}\n${' '.repeat(indent)}${close.trimStart()}`;
  }
  return `${open.trimEnd()}\n${parts.map(([name, x]) => `${space}${name}${inspect(x, how, indent + 2 + [...name].length, indent + 2, depth + 1)}`).join(',\n')}\n${' '.repeat(indent)}${close.trimStart()}`;
}

export function equal(a, b, how = {}) {
  if (a === b) return !(a instanceof Float && Number.isNaN(a.v));
  if (isNumeric(a) && isNumeric(b)) return (!how.strict || typeName(a) === typeName(b)) && plainNumber(a) == plainNumber(b); // eslint-disable-line eqeqeq -- Int and BigInt
  if (a instanceof Decimal || b instanceof Decimal) return (a instanceof Decimal && b instanceof Decimal) || (!how.strict && (isWhole(a) || isWhole(b))) ? compareDecimals(toDecimal(a), toDecimal(b)) === 0 : false;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => equal(x, b[i], how));
  if (a.k !== b.k) return false;
  if (a.k === 'variant') return a.name === b.name && equal(a.args, b.args, how);
  if (a.k === 'tuple') return equal(a.items, b.items, how);
  if (a.k === 'address') return a.registry === b.registry && a.name === b.name && a.node?.id === b.node?.id;
  if (a.k === 'map') return a.entries.size === b.entries.size && [...a.entries].every(([key, [, x]]) => b.entries.has(key) && equal(x, b.entries.get(key)[1], how));
  if (a.k === 'set') return a.entries.size === b.entries.size && [...a.entries.keys()].every((key) => b.entries.has(key));
  if (a.k === 'table') return a.entries === b.entries;
  if (a.k === 'caller') return a.item === b.item;
  if (a.k === 'char') return a.v === b.v;
  if (a.k === 'bytes') return a.data.length === b.data.length && a.data.every((x, i) => x === b.data[i]);
  if (how.identity && a.own) return false;
  if (a.k === 'struct') return a.type === b.type && a.ctor === b.ctor && a.fields.size === b.fields.size && [...a.fields].every(([k, x]) => equal(x, b.fields.get(k), how));
  return false;
}

/** Text cut into what this language calls characters. Bytes are numbers. */
export function characters(text, cfg) {
  if (cfg.textUnit === 'byte') return [...new TextEncoder().encode(text)];
  return cfg.textUnit === 'grapheme' ? Array.from(new Intl.Segmenter().segment(text), (s) => s.segment) : [...text];
}

/** A copy that shares nothing that can change. Addresses, functions and open files stay what they are. */
export function deepCopy(v) {
  if (!v || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(deepCopy);
  if (v.k === 'tuple') return tuple(v.items.map(deepCopy));
  if (v.k === 'variant') return v.args.length ? variant(v.name, ...v.args.map(deepCopy)) : v;
  if (v.k === 'struct') return { ...v, fields: new Map([...v.fields].map(([key, x]) => [key, deepCopy(x)])) };
  if (v.k === 'map') return { ...v, entries: new Map([...v.entries].map(([key, [k, x]]) => [key, [k, deepCopy(x)]])) };
  return v;
}
