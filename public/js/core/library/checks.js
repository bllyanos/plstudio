import { fieldKey, shapesIn } from '../formats.js';
import { Bytes, Decimal, Float, NONE, dict, format, isInt, parseDecimal, shortName } from '../values.js';
import { patternOf } from './regex.js';

/** The rules of `validations`: what a program notes about its types, looked at in a value. */

const LETTER = /^[\p{Alphabetic}\p{N}]+$/u;
const isDomain = (s) => s.split('.').every((part) => part && part.length <= 63 && !part.startsWith('-') && !part.endsWith('-') && LETTER.test(part.replaceAll('-', 'a')));
const isPort = (s) => /^\d*$/.test(s) && s !== '' && Number(s) < 65536;
/** Close to what a browser takes: letters and digits around one `@`, and a domain with a dot. */
export function isEmail(s) {
  const i = s.lastIndexOf('@');
  if (i === -1) return false;
  const name = s.slice(0, i), domain = s.slice(i + 1);
  return name.length > 0 && name.length <= 64 && s.length <= 254 && !/^\.|\.$|\.\./.test(name) && /^[\p{Alphabetic}\p{N}.!#$%&'*+/=?^_`{|}~-]+$/u.test(name) && domain.includes('.') && isDomain(domain);
}
export function isUrl(s) {
  const rest = /^https?:\/\/(.*)$/s.exec(s)?.[1];
  if (rest === undefined || /[\s\p{Cc}]/u.test(s)) return false;
  const place = rest.split(/[/?#]/)[0].replace(/^.*@/, '');
  if (place.startsWith('[')) return /^\[[\da-fA-F:.]*:[\da-fA-F:.]*\](:\d+)?$/.test(place) && isPort(/\]:(.*)$/.exec(place)?.[1] ?? '0');
  const [, host, port = '0'] = /^([^:]*)(?::(.*))?$/.exec(place);
  return isDomain(host) && isPort(port);
}

/** The path to something in a value: its first name can be another one there. */
export function placed(path, at, names) {
  const [, first, rest] = /^([^.[]*)(.*)$/s.exec(at);
  const own = names.get(first) ?? first;
  return `${path}${path && own ? '.' : ''}${own}${rest}`;
}

const notesOf = (x) => (x?.notes ?? []).filter((n) => n.of.startsWith('validations.'));
/** The number that a limit stands for, or the name of a setting that says it. */
export const limitOf = (note) => { const call = note.args[0]; return { name: shortName(call.callee?.name ?? call.name), value: (call.args[0].value ?? call.args[0]) }; };

/** The settings that the rules of a type ask for, each one once. */
function keysOf(rt, value) {
  const out = new Set(), seen = new Set();
  const add = (x) => { for (const n of notesOf(x)) if (/\.(Min|Max)$/.test(n.of)) { const l = limitOf(n); if (l.name === 'Config') out.add(l.value.value ?? l.value); } };
  const type = (t) => {
    (t?.args ?? []).forEach(type);
    const decl = rt.decls.get(t?.name);
    if (!decl || seen.has(t.name)) return;
    seen.add(t.name);
    add(decl);
    for (const s of shapesIn(decl, rt.decls)) for (const f of s.fields) { add(f); type(f.ann); }
  };
  const look = (v) => {
    if (Array.isArray(v)) v.forEach(look);
    else if (v?.k === 'tuple') v.items.forEach(look);
    else if (v?.k === 'variant') v.args.forEach(look);
    else if (v?.k === 'map') for (const [k, x] of v.entries.values()) { look(k); look(x); }
    else if (v?.k === 'struct') { type({ name: v.type }); for (const x of v.fields.values()) look(x); }
  };
  look(value);
  return [...out];
}

/** Goes through a value, notes what breaks a rule, and who has rules of their own. */
function* steps(rt, value, limits, isJson, broken, ask) {
  const found = [];
  const breaks = function* (note, v) {
    const rule = shortName(note.of);
    if (rule === 'Email') return isEmail(v) ? null : 'is no email address';
    if (rule === 'Url') return isUrl(v) ? null : 'is no address that starts with http:// or https://';
    if (rule === 'Pattern') { const [pattern, message] = yield* rt.evalArgs(note.args, rt.globals); return patternOf(pattern, true).test(v) ? null : message; }
    const [limit] = yield* rt.evalArgs(note.args.slice(0, 1), rt.globals);
    const wanted = [...limit.fields.values()][0];
    const n = shortName(limit.ctor) === 'Config' ? limits.get(wanted) : wanted;
    if (n === undefined) return `cannot be checked, as there is no number for \`${wanted}\``;
    const isMin = rule === 'Min', word = isMin ? 'least' : 'most';
    const isWrong = (x) => (isMin ? x < n : x > n);
    const counted = (count, one, many) => (isWrong(count) ? `needs at ${word} ${n} ${n === 1 ? one : many}, and has ${count}` : null);
    if (typeof v === 'string') return counted([...v].length, 'character', 'characters');
    if (v instanceof Bytes) return counted(v.data.length, 'byte', 'bytes');
    if (Array.isArray(v)) return counted(v.length, 'item', 'items');
    if (v?.k === 'map') return counted(v.entries.size, 'entry', 'entries');
    let out;
    if (v instanceof Decimal) { const by = parseDecimal(String(n)); out = isMin ? v.n < by.n * 10n ** BigInt(v.scale) : v.n > by.n * 10n ** BigInt(v.scale); }
    else { const x = v instanceof Float ? v.v : isInt(v) ? v : v.v; out = Number.isNaN(x) || isWrong(x); }
    return out ? `has to be at ${word} ${n}` : null;
  };
  /** Rules that stand at a field or a newtype. */
  const obey = function* (notes, v, path) {
    if (!notes.length) return;
    while (v?.k === 'struct' && rt.decls.get(v.type)?.distinct) v = [...v.fields.values()][0];
    if (v === NONE || (v?.k === 'variant' && v.name === 'None')) return;
    if (v?.k === 'variant' && v.name === 'Some') return yield* obey(notes, v.args[0], path);
    for (const n of notes) { const why = yield* breaks(n, v); if (why !== null) found.push(broken(path, why)); }
  };
  const look = function* (v, path) {
    if (Array.isArray(v)) { for (const [i, x] of v.entries()) yield* look(x, `${path}[${i}]`); return; }
    if (v?.k === 'tuple') { for (const [i, x] of v.items.entries()) yield* look(x, `${path}[${i}]`); return; }
    if (v?.k === 'variant') { for (const x of v.args) yield* look(x, path); return; }
    if (v?.k === 'map') { for (const [k, x] of v.entries.values()) { const at = `${path}[${format(k, rt.nil, true)}]`; yield* look(k, at); yield* look(x, at); } return; }
    if (v?.k !== 'struct') return;
    const decl = rt.decls.get(v.type);
    if (!decl) return;
    const shape = shapesIn(decl, rt.decls).find((s) => s.name === (v.ctor ?? v.type));
    const names = new Map();
    if (decl.distinct) { yield* obey(notesOf(decl), v, path); yield* look([...v.fields.values()][0], path); }
    else for (const f of shape.fields) {
      const own = isJson ? fieldKey(f, rt.cfg) : f.name;
      if (own !== f.name) names.set(f.name, own);
      const at = path ? `${path}.${own}` : own, x = v.fields.get(f.name);
      yield* obey(notesOf(f), x, at);
      yield* look(x, at);
    }
    const rules = rt.impls.get(`${rt.ofLibrary('validations', 'Rules', 'name')}.of ${v.type}`);
    if (rules) found.push(ask(path, names, rules, v));
  };
  yield* look(value, '');
  return found;
}

export const checkedBy = (made) => ({
  'validations.keys': (rt, [value]) => keysOf(rt, value),
  'validations.steps': (rt, [value, limits, isJson], loc) => steps(rt, value, new Map(limits.entries.values()), isJson,
    (path, message) => made(rt, 'validations', 'Broken', { problem: made(rt, 'validations', 'Problem', { path, message }, loc) }, loc),
    (path, names, rules, v) => made(rt, 'validations', 'Ask', { path, names: dict([...names], rt.how), rules: { k: 'native', name: 'rules', spec: { min: 0, max: 0, fn: (self, args, at) => self.call(rules, [v], at) } } }, loc)),
  'validations.placed': (rt, [path, at, names]) => placed(path, at, new Map(names.entries.values())),
});
