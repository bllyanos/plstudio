import { Digits, asResult, dataOf, fieldKey, fit, isSingle, jsonText, parseJson, plainOf, problemsOf, put, shapesIn, treeOf, varsOf, writeJson } from '../formats.js';
import { PLError } from '../errors.js';
import { printType } from '../printer.js';
import { NONE, dict, format, shortName, struct, variant } from '../values.js';
import { checkedBy } from './checks.js';
import { parseYaml, writeYaml } from './yaml.js';

/** What `json`, `yaml`, `validations`, `reflection` and `args` do: data as text, and what types say about themselves. */

const some = (x) => (x === undefined || x === null ? NONE : variant('Some', x));
/** A struct of the library. */
export const made = (rt, module, name, fields, loc) => rt.construct(rt.ofLibrary(module, name), Object.entries(fields).map(([key, value]) => ({ name: key, value })), loc);

function* onlyDocument(text) {
  const all = parseYaml(text);
  if (all.length > 1) throw new PLError(`there are ${all.length} documents in this text, and \`yaml.parse_all\` reads them`, null, 'data');
  return all[0] ?? null;
}
/** Anything that is wrong with the text as a whole is an Err as well. */
function* asData(make) {
  try { return yield* asResult(make); } catch (e) {
    if (e instanceof PLError && e.phase === 'data') return variant('Err', e.message);
    throw e;
  }
}

/** A form as browsers send it, as names and texts, or null. */
export function formParts(text) {
  try {
    return text.split('&').filter(Boolean).map((p) => { const [, name, value = ''] = /^([^=]*)=?(.*)$/s.exec(p); return [name, value].map((s) => decodeURIComponent(s.replaceAll('+', ' '))); });
  } catch { return null; }
}
/** What was left empty is missing where that is possible, and a box that is not checked is not sent at all. */
function formData(rt, sent, type) {
  const out = new Map(), left = new Map();
  for (const [name, value] of sent) left.set(name, [...(left.get(name) ?? []), value]);
  for (const f of rt.decls.get(type.name)?.whole ?? rt.decls.get(type.name)?.fields ?? []) {
    const mine = left.get(f.name);
    left.delete(f.name);
    if (f.ann.name === 'List') out.set(f.name, mine ?? []);
    else if (f.ann.name === 'Bool') out.set(f.name, mine !== undefined && mine.at(-1) !== 'false');
    else if (mine && !(f.ann.name === 'Option' && mine.at(-1) === '')) out.set(f.name, mine.at(-1));
  }
  for (const [name, all] of left) out.set(name, all.at(-1));
  return out;
}

/** `validations.json` and `form` know from their result what they read. The rest of them stands in the library. */
function* readAndCheck(rt, data, type, look, isJson, loc) {
  const read = yield* asResult(
    function* () { return yield* fit(rt, data(), type, '', loc, isJson ? 'json' : 'texts'); },
    (e) => problemsOf(e, (path, message) => made(rt, 'validations', 'Problem', { path, message }, loc)),
  );
  if (read.name === 'Err') return read;
  const nothing = { k: 'native', name: 'look', spec: { min: 1, max: 1, fn: () => NONE } };
  return yield* rt.call(rt.globals.find('validations.checked').value, [read.args[0], look ?? nothing, isJson], loc);
}
const readForm = (text) => () => { const parts = formParts(text); if (!parts) throw new PLError('', null, 'form'); return parts; };
function* form(rt, [text, look], loc, type) {
  try { return yield* readAndCheck(rt, () => formData(rt, readForm(text)(), type), type, look, false, loc); } catch (e) {
    if (e instanceof PLError && e.phase === 'form') return variant('Err', [made(rt, 'validations', 'Problem', { path: '', message: 'this is no form as browsers send it' }, loc)]);
    throw e;
  }
}
const json = (rt, [text, look], loc, type) => readAndCheck(rt, () => parseJson(text), type, look, true, loc);

// ---- types, looked at by a program

const declOf = (rt, of) => rt.decls.get(of.name) ?? rt.decls.get(of.type);
/** A field or a variant as a program sees it. Where it came from goes along, for `reflection.note`. */
const placed = (value, of) => { Object.defineProperty(value, 'of', { value: of }); return value; };
function* fieldsOf(rt, decl, fields, loc, as = 'Field') {
  const out = [];
  for (const f of fields) {
    const kind = printType(shorten(f.ann), rt.cfg);
    const fallback = f.default ? some(format(bare(rt, yield* rt.ev(f.default, rt.globals)))) : NONE;
    out.push(placed(made(rt, 'reflection', as, { place: place(rt, f, loc), name: f.name, kind, default: fallback, docs: rt.docsOf(decl, f.name) }, loc), f));
  }
  return out;
}
const fieldsIn = (decl) => (decl.kind === 'adt' ? decl.variants.find((v) => v.name === decl.name)?.fields ?? [] : decl.whole ?? decl.fields);
/** `User.age` as a value. Where nothing says what a parameter of the type is, it is Void. */
export function* fieldAlone(rt, { of, name }, loc) {
  const decl = rt.decls.get(of), field = fieldsIn(decl).find((f) => f.name === name);
  const open = new Set((decl.typeParams ?? []).map((p) => p.name));
  const settled = (t) => (!t ? t : open.has(t.name) ? { name: 'Unit' } : { ...t, args: t.args?.map(settled) });
  const [value] = yield* fieldsOf(rt, decl, [{ ...field, ann: settled(field.ann), is: field }], loc, 'FieldOf');
  return value;
}
/** What stands in a value whose type only has a name of its own. */
const bare = (rt, v) => (v?.k === 'struct' && rt.decls.get(v.type)?.distinct ? bare(rt, [...v.fields.values()][0]) : v);
const shorten = (t) => (t?.name ? { ...t, name: shortName(t.name), args: t.args?.map(shorten) } : t);
/** The same part of a program always has the same place. */
const place = (rt, part, loc) => {
  rt.places ??= new Map();
  const of = part.is ?? part;
  if (!rt.places.has(of)) rt.places.set(of, rt.places.size + 1);
  return rt.construct(rt.ofLibrary('reflection', 'Place'), [{ value: rt.places.get(of) }], loc);
};

function* note(rt, [of, wanted], loc) {
  const found = (of.of ?? declOf(rt, of))?.notes?.find((n) => n.of === wanted.name);
  if (!found) return NONE;
  const args = yield* rt.evalArgs(found.args, rt.globals);
  return variant('Some', args.length > 1 ? { k: 'tuple', items: args } : args[0]);
}

/** A value of a type, made of its fields. `as` says how texts are taken. */
const build = (as) => function* (rt, [of, fields], loc) {
  const data = new Map([...fields.entries.values()].map(([name, x]) => [name, dataOf(rt, x, loc)]));
  return yield* asResult(() => fit(rt, data, { name: of.name, args: [] }, '', loc, as));
};

/** Whether one text can stand for a value: strings, numbers and variants without fields, or an Option of them. */
function isCell(rt, type) {
  const of = plainOf(type, rt.decls), decl = rt.decls.get(of.name);
  if (of.name === 'Option') return isCell(rt, of.args[0]);
  if (decl) return !isSingle(decl) && decl.variants.every((v) => !v.fields.length);
  return !['List', 'Set', 'Map', 'Tuple', 'Unit', 'Function'].includes(of.name);
}
/** What the columns are called for a struct that is a row of a table, and what is in them. */
function rowOf(rt, type, loc) {
  const decl = rt.decls.get(type.name), vars = varsOf(decl, type);
  return shapesIn(decl, rt.decls)[0].fields.map((f) => {
    const of = put(f.ann, vars);
    if (!isCell(rt, of)) throw new PLError(`\`${f.name}\` in ${printType(shorten(type), rt.cfg)} is ${printType(shorten(of), rt.cfg)}, and a cell of CSV holds a single value`, loc);
    return { key: fieldKey(f, rt.cfg, 'csv'), of };
  });
}
/** The cells of a row, as data for a struct. */
function cellsOf(rt, header, cells, type, loc) {
  const out = new Map();
  for (const { key, of } of rowOf(rt, type, loc)) {
    const at = header.indexOf(key), own = plainOf(of, rt.decls), is = plainOf(own.name === 'Option' ? own.args[0] : own, rt.decls);
    if (at === -1 || at >= cells.length) continue;
    const isNumber = ['Int', 'Float', 'Decimal'].includes(is.name) || rt.sizes.has(is.name);
    out.set(key, own.name === 'Option' && cells[at] === '' ? null : isNumber ? cells[at].trim() : is.name === 'Bool' ? cells[at].trim().toLowerCase() : cells[at]);
  }
  return out;
}

export const DATA = {
  'csv.build': (rt, [header, cells], loc, type) => asResult(() => fit(rt, cellsOf(rt, header, cells, type, loc), type, '', loc, 'csv')),
  'csv.header': (rt, [rows], loc, type, vars) => rowOf(rt, vars?.get('A') ?? { name: rows[0].type }, loc).map((c) => c.key),
  'csv.cells': (rt, [row], loc) => [...dataOf(rt, row, loc, 'csv').values()].map((d) => (d === null ? '' : typeof d === 'string' ? d : d instanceof Digits ? d.text : String(d))),
  'json.parse': (rt, [text], loc) => asResult(function* () { return treeOf(rt, parseJson(text, true), loc); }),
  'json.from': (rt, [value], loc, type, vars) => treeOf(rt, dataOf(rt, value, loc, 'json', vars?.get('A')), loc),
  'json.write': (rt, [value], loc, type, vars) => writeJson(rt, value, loc, vars?.get('A')),
  'json.pretty': (rt, [value], loc, type, vars) => jsonText(dataOf(rt, value, loc, 'json', vars?.get('A')), true, loc),
  'yaml.parse': (rt, [text], loc) => asData(function* () { return treeOf(rt, yield* onlyDocument(text), loc); }),
  'yaml.parse_all': (rt, [text], loc) => asResult(function* () { return parseYaml(text).map((d) => treeOf(rt, d, loc)); }),
  'yaml.read': (rt, [text], loc, type) => asData(function* () { return yield* fit(rt, yield* onlyDocument(text), type, '', loc, 'yaml'); }),
  'yaml.write': (rt, [value], loc, type, vars) => writeYaml(dataOf(rt, value, loc, 'yaml', vars?.get('A'))),
  'validations.json': json,
  'validations.form': form,
  ...checkedBy(made),
  'reflection.name': (rt, [of]) => shortName(of.name),
  'reflection.docs': (rt, [of]) => rt.docsOf(declOf(rt, of)),
  'reflection.fields': (rt, [of], loc) => { const decl = declOf(rt, of); return fieldsOf(rt, decl, fieldsIn(decl), loc); },
  *'reflection.variants'(rt, [of], loc) {
    const decl = declOf(rt, of), out = [];
    for (const v of decl.kind === 'adt' ? decl.variants : [decl]) out.push(placed(made(rt, 'reflection', 'Variant', { place: place(rt, v, loc), name: shortName(v.name), docs: v === decl ? rt.docsOf(decl) : rt.docsOf(decl, v.name), fields: yield* fieldsOf(rt, decl, v.fields, loc) }, loc), v));
    return out;
  },
  'reflection.note': note,
  'reflection.build': build('plain'),
  'args.fit': build('texts'),
};
