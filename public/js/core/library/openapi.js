import { fieldKey, shapeKey, shapesIn } from '../formats.js';
import { shortName } from '../values.js';
import { printType } from '../printer.js';
import { limitOf } from './checks.js';

/** What a type looks like in JSON, as a JSON Schema for the module `openapi`. */

const INT = { type: 'integer', format: 'int64' };
const PLAIN = {
  Int: INT, I64: INT, I32: { type: 'integer', format: 'int32' }, U64: { type: 'integer', minimum: 0 },
  Float: { type: 'number' }, Decimal: { type: 'number' }, Bool: { type: 'boolean' }, String: { type: 'string' }, Bytes: { type: 'string', contentEncoding: 'base64' }, Unit: { type: 'null' },
};
const LIMITS = { Min: ['minimum', 'minLength', 'minItems', 'minProperties'], Max: ['maximum', 'maxLength', 'maxItems', 'maxProperties'] };
const orNull = (schema) => ({ anyOf: [schema, { type: 'null' }] });
/** Other letters are not allowed in a name there. */
const plainly = (text) => text.split(/[^\p{Alphabetic}\p{N}_]+/u).filter(Boolean).join('_').replace(/[^\0-\x7f]/gu, '_');

/** What an Option is about, also one in another. */
const within = (t) => (t?.name === 'Option' ? within(t.args[0]) : t);

/** Only what is written out and short. */
function literal(node) {
  if (node?.type === 'Unary' && node.op === '-') { const n = literal(node.value); return n === undefined ? n : -n; }
  if (!['Num', 'Str', 'Bool'].includes(node?.type)) return undefined;
  const { value } = node;
  return typeof value === 'object' ? Number(value.v) : typeof value === 'bigint' ? Number(value) : value;
}

/** The schema of a type, with those that it needs by their names. */
export function schemaOf(rt, type) {
  const names = rt.schemaNames ??= new Map(), parts = {};
  const shown = (t) => ({ ...t, name: shortName(t.name), args: (t.args ?? []).map(shown) });
  const filled = (t, vars) => (!t ? t : vars.get(t.name) ?? { ...t, args: (t.args ?? []).map((a) => filled(a, vars)) });
  const about = (text) => (text ? { description: text } : {});

  /** `Page[User]` is `Page_User` there. Two types with the same name get different ones. */
  const nameOf = (t) => {
    const whole = printType(t, rt.cfg);
    if (!names.has(whole)) {
      const plain = plainly(printType(shown(t), rt.cfg)), taken = new Set(names.values());
      let name = plain;
      for (let i = 2; taken.has(name); i++) name = `${plain}_${i}`;
      names.set(whole, name);
    }
    return names.get(whole);
  };
  const write = (t) => {
    const [a, b] = t?.args ?? [], decl = rt.decls.get(t?.name);
    if (!decl && Object.hasOwn(PLAIN, t?.name ?? '')) return PLAIN[t.name];
    if (!decl && /^[IU]\d+$/.test(t?.name)) { const bits = Number(t.name.slice(1)); return { type: 'integer', ...(t.name[0] === 'U' ? { minimum: 0, maximum: 2 ** bits - 1 } : { minimum: -(2 ** (bits - 1)), maximum: 2 ** (bits - 1) - 1 }) }; }
    if (t?.name === 'List') return { type: 'array', items: write(a) };
    if (t?.name === 'Map') return { type: 'object', additionalProperties: write(b) };
    if (t?.name === 'Option') return a?.name === 'Option' ? write(a) : orNull(write(a)); // one in another is null as well
    if (t?.name === 'Tuple') return { type: 'array', prefixItems: t.args.map(write), minItems: t.args.length, maxItems: t.args.length };
    if (!decl || t.name === 'json.Json' || (t.name === 'Json' && decl.inLibrary)) return {};
    const vars = new Map((decl.typeParams ?? []).map((p, i) => [p.name, t.args?.[i]]));
    if (decl.distinct) { const inner = filled(decl.variants[0].fields[0].ann, vars); return { ...write(inner), ...rules(decl, inner), ...about(rt.docsOf(decl)) }; }
    const name = nameOf(t);
    if (!Object.hasOwn(parts, name)) { parts[name] = null; parts[name] = declared(decl, vars); }
    return { $ref: `#/components/schemas/${name}` };
  };
  function declared(decl, vars) {
    const isStruct = decl.kind !== 'adt' || (decl.variants.length === 1 && decl.variants[0].name === decl.name), words = [], shapes = [];
    for (const s of shapesIn(decl, rt.decls)) {
      if (!isStruct && !s.fields.length) { words.push(shapeKey(s)); continue; }
      const properties = isStruct ? {} : { type: { const: shapeKey(s) } }, required = isStruct ? [] : ['type'];
      for (const f of s.fields) {
        const whole = filled(f.ann, vars), isOption = whole?.name === 'Option', inner = within(whole), key = fieldKey(f, rt.cfg), given = literal(f.default);
        // Rules are about what is in the Option.
        const schema = { ...write(inner), ...rules(f, inner) };
        properties[key] = { ...(isOption ? orNull(schema) : schema), ...about(rt.docsOf(decl, f.name)), ...(given !== undefined && { default: given }) };
        if (!f.default && !isOption) required.push(key);
      }
      shapes.push({ type: 'object', properties, ...(required.length && { required }), ...(isStruct ? {} : about(rt.docsOf(decl, s.name))) });
    }
    if (words.length) shapes.unshift({ type: 'string', enum: words });
    return { ...(shapes.length === 1 ? shapes[0] : { oneOf: shapes }), ...about(rt.docsOf(decl)) };
  }
  function rules(noted, of) {
    for (let decl = rt.decls.get(of?.name); decl?.distinct; decl = rt.decls.get(of?.name)) of = decl.variants[0].fields[0].ann;
    const limits = {}, texts = {};
    for (const n of (noted.notes ?? []).filter((x) => x.of.startsWith('validations.'))) {
      const rule = shortName(n.of);
      if (LIMITS[rule]) {
        // The other kind asks the program when it runs.
        const limit = limitOf(n), value = literal(n.args[0].args?.[0]?.value?.type ? n.args[0].args[0].value : n.args[0].args?.[0]);
        if (limit.name === 'Fixed' && value !== undefined && of?.name !== 'Bytes') limits[LIMITS[rule][{ String: 1, List: 2, Map: 3 }[of?.name] ?? 0]] = value;
      } else if (rule === 'Email') texts.format = 'email';
      else if (rule === 'Url') texts.format = 'uri';
      else if (rule === 'Pattern' && n.args[0].type === 'Str') texts.pattern = `^(?:${n.args[0].value})$`;
    }
    return { ...limits, ...texts };
  }
  const schema = write(type);
  return JSON.stringify({ schema, parts });
}

export const OPENAPI = { 'openapi.schema': (rt, args, loc, reads, binds) => schemaOf(rt, binds?.get('A')) };
