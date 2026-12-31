/**
 * Patterns, apart from how they are written: the versions of a function become one function
 * that looks at its arguments, and a set of patterns can be asked what it leaves out.
 */
import { PLError } from './errors.js';
import { printBytes } from './values.js';

/** Whether two messages are one: they share their name and, where functions can differ in it, how many values they carry. */
export const sameMessage = (cfg, a, b) => a.name === b.name && (cfg.fnClauses !== 'clauses' || a.params.length === b.params.length);

/** The versions inside a function or handler, or null if it has one body for everything. */
export const versionsOf = (node) => (node?.body?.[0]?.type === 'Versions' ? node.body[0].arms : null);

const WILD = Object.freeze({ type: 'PWild' });
const takes = (node) => node.params.filter((p) => p.name !== 'self');
const isFunction = (node) => node.type === 'Fn' || node.type === 'Handler';
const same = (a, b) => a.type === b.type && a.name === b.name && a.params.length === b.params.length && takes(a).length === takes(b).length;

/**
 * Joins neighbours with the same name and number of parameters. A line without a body comes
 * first and holds the types. `fail(message, loc)` throws.
 */
export function joinVersions(nodes, fail, { counts = true, empty = false } = {}) {
  const out = [];
  for (let i = 0; i < nodes.length;) {
    const group = [nodes[i++]];
    if (isFunction(group[0])) while (i < nodes.length && isFunction(nodes[i]) && same(group[0], nodes[i])) group.push(nodes[i++]);
    out.push(isFunction(group[0]) ? join(group, fail, empty) : group[0]);
  }
  out.filter(isFunction).forEach((node, i, all) => {
    const before = all.slice(0, i).find((other) => other.name === node.name);
    if (before && same(before, node)) fail(`the clauses of \`${node.name}\` have to stand together`, node.loc);
    if (before && !counts) fail(`every clause of \`${node.name}\` takes the same number of values`, node.loc);
  });
  return out;
}

function join(group, fail, empty) {
  const [first] = group;
  const { name } = first;
  const head = first.body ? null : first;
  const versions = head ? group.slice(1) : group;
  if (!versions.length && empty) return { ...head, body: [] };
  if (!versions.length) fail(`\`${name}\` only has a line with its types. Give it a body, or put its clauses below`, head.loc);
  const { when, ...only } = first;
  if (!head && versions.length === 1 && !when && first.params.every((p) => !p.pattern)) return only;
  for (const v of versions) {
    if (!v.body) fail(`the line with the types of \`${name}\` goes above its first clause`, v.loc);
    if (v.ret || v.typeParams || v.params.some((p) => p.ann || p.default)) fail(`${head ? `\`${name}\` has its types in the line above, so its clauses only have patterns` : `\`${name}\` ${versions.length > 1 ? 'has several clauses' : 'has a pattern'}, so its types go in a line of their own above`}`, v.loc);
    if (v.from && (head || v !== first)) fail(`\`from\` stands once, in the line with the types of \`${name}\` above its clauses`, v.loc);
    if (head ? (v.vis && v.vis !== head.vis) || (v.async && !head.async) : v.vis !== first.vis || v.async !== first.async) fail(`every clause of \`${name}\` has to start the same way`, v.loc);
  }
  const params = first.params.map((p, i) => {
    if (p.name === 'self' || head) return p;
    const names = new Set(versions.map((v) => v.params[i].name).filter((n) => n && n !== '_'));
    // Nobody can write this name, so it only shows up in messages.
    return { name: names.size === 1 ? [...names][0] : `argument ${takes(first).indexOf(p) + 1}`, ann: null };
  });
  const arms = versions.map((v) => ({
    patterns: takes(v).map((p) => p.pattern ?? (p.name === '_' ? { type: 'PWild', loc: p.loc } : { type: 'PBind', name: p.name, loc: p.loc })),
    when: v.when ?? null, body: v.body, loc: v.loc,
  }));
  for (const arm of arms) namedOnce(arm.patterns, fail);
  return { ...(head ?? only), params, body: [{ type: 'Versions', name, arms, loc: first.loc }] };
}

/** Every name a pattern gives to a part of the value. Around `or` they are the same on both sides. */
export const patternNames = (p) => namesIn(p).map((x) => x.name);
const namesIn = (p) => (p.type === 'PBind' ? [{ name: p.name, loc: p.loc }] : p.type === 'POr' ? namesIn(p.items[0]) : [...partsOf(p).flatMap(namesIn), ...(p.type === 'PWhole' ? [{ name: p.name, loc: p.nameLoc ?? p.loc }] : [])]);

/** Every name that stands for a size in a pattern, as in `Bytes(size)`. */
export const patternSizes = (p) => [...(p.units ?? []).map((u) => u?.size).filter((x) => x?.type), ...partsOf(p).flatMap(patternSizes)];

/** The patterns inside a pattern. Fields are in `fields` while they still have their names, and in `args` once they are in order. */
const partsOf = (p) => [...(p.args ?? []), ...(p.fields ?? []).map((f) => f.pattern), ...(p.items ?? []), ...(p.rest ? [p.rest] : []), ...(p.type === 'PWhole' ? [p.pattern] : [])];

/** The same pattern with every part inside it, and then itself, replaced by what `change` makes of it. */
export function mapPattern(p, change) {
  const into = (x) => mapPattern(x, change);
  return change({
    ...p, ...(p.args && { args: p.args.map(into) }), ...(p.items && { items: p.items.map(into) }), ...(p.rest && { rest: into(p.rest) }), ...(p.type === 'PWhole' && { pattern: into(p.pattern) }),
    ...(p.fields && { fields: p.fields.map((f) => ({ ...f, pattern: into(f.pattern) })) }),
  });
}

/** Fails if a name stands for two parts. `(x, x)` looks like a test for equal parts, and would not be one. */
export function namedOnce(patterns, fail) {
  const seen = new Set();
  const walk = (p) => {
    if (p.type === 'POr') { walk(p.items[0]); return; }
    partsOf(p).forEach(walk);
    if (p.type === 'PBind' || p.type === 'PWhole') { if (seen.has(p.name)) fail(`\`${p.name}\` stands for two parts of this pattern. Give them different names, and compare those`, p.nameLoc ?? p.loc); seen.add(p.name); }
  };
  patterns.forEach(walk);
}

/** `first or second`. Fails if a name stands on one side only, as nobody knew its value then. */
export function eitherOf(patterns, fail) {
  const items = patterns.flatMap((p) => (p.type === 'POr' ? p.items : [p]));
  const first = namesIn(items[0]);
  for (const p of items) {
    namedOnce([p], fail);
    const own = namesIn(p);
    const lone = own.find((n) => !first.some((f) => f.name === n.name)) ?? first.find((f) => !own.some((n) => n.name === f.name));
    if (lone) fail(`\`${lone.name}\` stands on one side of \`or\` only, so it would not always have a value. Write \`_\`, or a branch for each`, lone.loc);
  }
  return { type: 'POr', items };
}

// ---- alternatives ---------------------------------------------------------
/** So many patterns can one branch stand for. Each `or` in a tuple multiplies them. */
const MOST_WAYS = 1000;
const TOO_MANY = `with every \`or\` in it, this stands for more than ${MOST_WAYS} patterns. Take it apart into several branches`;
const hasOr = (p) => p.type === 'POr' || partsOf(p).some(hasOr) || Boolean(p.among?.some(hasOr));

/** The same patterns without any `or`: every way in which values can fit, in their order. */
export function eachWay(row, loc = row[0]?.loc) {
  if (!row.some(hasOr)) return [row];
  let out = [[]];
  for (const p of row) {
    const ways = waysOf(p, loc);
    if (out.length * ways.length > MOST_WAYS) throw new PLError(TOO_MANY, loc, 'check');
    out = out.flatMap((before) => ways.map((way) => [...before, way]));
  }
  return out;
}

function waysOf(p, loc) {
  if (!hasOr(p)) return [p];
  const of = (parts, make) => eachWay(parts, loc).map(make);
  const several = p.type === 'POr' ? p.items : p.among;
  if (several) {
    const all = several.flatMap((x) => waysOf(x, loc));
    if (all.length > MOST_WAYS) throw new PLError(TOO_MANY, loc, 'check');
    return all;
  }
  if (p.type === 'PWhole') return waysOf(p.pattern, loc).map((pattern) => ({ ...p, pattern }));
  if (p.fields) return of(p.fields.map((f) => f.pattern), (parts) => ({ ...p, fields: p.fields.map((f, i) => ({ ...f, pattern: parts[i] })) }));
  if (p.type === 'PCtor') return of(p.args, (args) => ({ ...p, args }));
  return of([...p.items, ...(p.rest ? [p.rest] : [])], (parts) => ({ ...p, items: parts.slice(0, p.items.length), ...(p.rest && { rest: parts.at(-1) }) }));
}

// ---- coverage -------------------------------------------------------------
const literalKey = (value) => (typeof value === 'string' ? JSON.stringify(value) : value?.k === 'char' ? `'${value.v}'` : value?.k === 'bytes' ? printBytes(value.data) : String(value?.k === 'float' ? value.v : value));

/** The same for two patterns that only differ in their names. */
const lookOf = (p) => JSON.stringify(p, (key, v) => (key === 'loc' || key === 'nameLoc' ? undefined : v?.type === 'PBind' ? WILD : typeof v === 'bigint' ? `${v}n` : v));
/** Text and bytes as something to compare. */
const flat = (v) => (v?.k === 'bytes' ? String.fromCharCode(...v.data) : v ?? '');

/** Whether a pattern for joined text or bytes takes everything that another one takes. */
function covers(p, other) {
  if (p?.type === 'PWhole') return covers(p.pattern, other);
  if (other?.type === 'PWhole') return covers(p, other.pattern);
  if (p?.type !== 'PJoin') return false;
  const [before, after] = [flat(p.before), flat(p.after)];
  if (other.type === 'PJoin') return flat(other.before).startsWith(before) && flat(other.after).endsWith(after);
  const text = other.type === 'PLiteral' && (typeof other.value === 'string' || other.value?.k === 'bytes') ? flat(other.value) : null;
  return text !== null && text.length >= before.length + after.length && text.startsWith(before) && text.endsWith(after);
}

/** What the outside of a pattern asks for, and the patterns inside. Null if anything fits. */
function outside(p) {
  switch (p.type) {
    case 'PWhole': return outside(p.pattern);
    case 'PLiteral': return { key: literalKey(p.value), parts: [] };
    case 'PJoin': case 'PBytes': return { key: lookOf(p), parts: [] };
    case 'PCtor': return { key: p.name, parts: p.args };
    case 'PTuple': return { key: 'tuple', parts: p.items };
    case 'PList':
      if (p.items.length) return { key: 'item', parts: [p.items[0], { ...p, items: p.items.slice(1) }] };
      return p.rest ? outside(p.rest) : { key: 'empty', parts: [] };
    default: return null;
  }
}

/** The pattern for one shape of a value. */
function inside(key, parts) {
  if (key === 'empty') return { type: 'PList', items: [], rest: null };
  if (key === 'item') return parts[1].type === 'PList' ? { ...parts[1], items: [parts[0], ...parts[1].items] } : { type: 'PList', items: [parts[0]], rest: parts[1] };
  if (key === 'tuple') return { type: 'PTuple', items: parts };
  if (key === 'true' || key === 'false' || key === 'null') return { type: 'PLiteral', value: { true: true, false: false, null: null }[key] };
  return { type: 'PCtor', name: key, args: parts.every((p) => p.type === 'PWild') ? [] : parts };
}

/** What a row still has to match once its first value is known to have this shape. */
function narrowed(row, { key, types, like }) {
  const own = outside(row[0]);
  if (own && own.key !== key) return like && covers(row[0], like) ? row.slice(1) : null;
  return [...types.map((_, i) => own?.parts[i] ?? WILD), ...row.slice(1)];
}
const narrow = (rows, shape) => rows.map((r) => narrowed(r, shape)).filter(Boolean);
const open = (rows) => rows.filter((r) => !outside(r[0])).map((r) => r.slice(1));
const heads = (rows) => rows.map((r) => outside(r[0])).filter(Boolean);

/**
 * Examples of values that no row matches. A row has one pattern per value. `shapes(type, heads)`
 * lists every shape a value of that type can have as `{ key, types }`, or gives null if there is no end to them or
 * no pattern in `heads` asks for one.
 */
export function uncovered(rows, types, shapes, limit = 4) {
  if (!types.length) return rows.length ? [] : [[]];
  const [type, ...rest] = types;
  const found = heads(rows);
  const all = shapes(type, found);
  if (!all) return uncovered(open(rows), rest, shapes, limit).map((left) => [WILD, ...left]);
  const out = [];
  for (const shape of all) {
    if (out.length >= limit) break;
    const n = shape.types.length;
    for (const left of uncovered(narrow(rows, shape), [...shape.types, ...rest], shapes, limit - out.length)) out.push([inside(shape.key, left.slice(0, n)), ...left.slice(n)]);
  }
  return out;
}

/** Whether anything is left for `row` after all the rows above it. */
export function reachable(rows, row, types, shapes) {
  if (!row.length) return !rows.length;
  const [type, ...rest] = types;
  const own = outside(row[0]);
  const found = heads(own ? [row, ...rows] : rows);
  const all = shapes(type, found);
  const into = (shape) => reachable(narrow(rows, shape), narrowed(row, shape), [...shape.types, ...rest], shapes);
  if (own) return into(all?.find((s) => s.key === own.key) ?? { key: own.key, types: own.parts.map(() => null), like: row[0] });
  return all ? all.some(into) : reachable(open(rows), row.slice(1), rest, shapes);
}
