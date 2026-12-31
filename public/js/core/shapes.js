import { builtinTypes, constructStyle, listsTypes, newWord, traitWord } from './lexer.js';
import { ABILITIES } from './checker.js';
import { applies, checksMessages, hasTraits } from './schema.js';
import { isPublic } from './naming.js';
import { PLError } from './errors.js';
import { holdsType } from './ast.js';
import { printType } from './printer.js';
import { eachWay, mapPattern, uncovered } from './patterns.js';

/**
 * What a program says about its own types, worked out once for the checker and the interpreter:
 * second names are replaced by what they stand for, every value and pattern has its fields in the
 * order they are declared, and fields that were left out get their default value.
 */

const fail = (message, loc) => { throw new PLError(message, loc, 'check'); };
/** Types that come with the language and hold no data of their own, or have no fixed form. */
const NO_IMPL = new Set(['Unit', 'Any', 'Tuple', 'Error', 'Future', 'Channel', 'Pid', 'Ref', 'Address', 'Response', 'File', 'Some', 'Ok', 'Err']);
const HOLDS = { List: 1, Option: 1, Set: 1, Result: 2, Map: 2 };
const sameType = (a, b) => (!a || !b ? !a && !b : a.name === b.name && Boolean(a.nullable) === Boolean(b.nullable) && Boolean(a.borrow) === Boolean(b.borrow) && (a.args ?? []).length === (b.args ?? []).length && (a.args ?? []).every((x, i) => sameType(x, b.args[i])));
const listed = (names) => names.map((n) => `\`${n}\``).join(', ');

/** Why code in the module `from` cannot use a field of a type, or null if it can. */
export function hiddenField(type, field, from, cfg) {
  if (!from || !type?.home || type.home === from) return null;
  if (type.opaque) return `\`${type.name}\` is opaque: only module \`${type.home}\` knows what is in it`;
  if (cfg.fieldPrivacy === 'each' && !type.distinct && field && !isPublic(field.name, field.vis, cfg)) return `\`${field.name}\` is private to module \`${type.home}\``;
  return null;
}

/** Whether the fields of a value can be given in order, by a language that has names for them. */
const inOrder = (c, cfg) => c.distinct || constructStyle(cfg) === 'order' || (cfg.fieldNames === 'shapes' && cfg.blocks !== 'sexpr' && c.kind === 'adt' && c.fields.length > 0);

/** How a value of a type is made here, with dots for what goes in: `Point { x: ..., y: ... }`. */
export function madeLike(ctor, cfg, pattern = false) {
  const { name, fields } = ctor;
  const style = ctor.distinct ? 'order' : constructStyle(cfg);
  const lisp = cfg.blocks === 'sexpr';
  const some = fields.slice(0, 3);
  const part = pattern ? '_' : '...';
  const list = some.map((f) => (style === 'order' ? part : lisp ? `:${f.name} ${part}` : `${f.name}: ${part}`));
  if (lisp) return `(${[name, ...list].join(' ')})`;
  const how = ctor.kind === 'class' && !pattern ? newWord(cfg) : 'none';
  const callee = { word: `new ${name}`, method: `${name}.new`, none: name }[how];
  return style === 'braces' ? `${callee} { ${list.join(', ')} }` : `${callee}(${list.join(', ')})`;
}

export function shapesOf(nodes, cfg) {
  const types = new Map();
  const ctors = new Map();
  const aliases = new Map();
  const known = builtinTypes(cfg);
  const style = constructStyle(cfg);
  const byName = style !== 'order';

  // ---- second names
  function expand(t, loc, through = []) {
    if (!t?.name) return t;
    const args = t.args?.map((a) => expand(a, loc, through));
    const alias = aliases.get(t.name);
    if (!alias) return { ...t, ...(args && { args }) };
    if (through.includes(t.name)) fail(`\`${t.name}\` stands for itself`, alias.loc);
    const names = (alias.typeParams ?? []).map((p) => p.name);
    if (names.length !== (args?.length ?? 0)) fail(`\`${t.name}\` takes ${names.length || 'no'} type${names.length === 1 ? '' : 's'}, not ${args?.length ?? 0}`, loc);
    const put = (x) => (!x ? x : names.includes(x.name) ? { ...args[names.indexOf(x.name)], ...(x.nullable && { nullable: true }) } : { ...x, ...(x.args && { args: x.args.map(put) }) });
    const to = expand(put(alias.to), loc, [...through, t.name]);
    return { ...to, ...(t.nullable && { nullable: true }), ...(t.borrow && { borrow: true }) };
  }

  // ---- declarations
  for (const node of nodes) {
    if (node.type !== 'TypeDecl' && node.type !== 'AliasDecl') continue;
    if (types.has(node.name) || aliases.has(node.name)) fail(`the type \`${node.name}\` is declared twice`, node.loc);
    if (known.has(node.name) && node.name !== 'Address' && node.type === 'AliasDecl') fail(`\`${node.name}\` is built into ${cfg.name}`, node.loc);
    if (node.type === 'AliasDecl') aliases.set(node.name, node);
    else types.set(node.name, node);
  }

  /** All fields of a struct or class, with those of the classes it extends in front. */
  function fieldsOf(node, through = []) {
    if (!node.parent) return node.fields;
    const parent = types.get(node.parent);
    if (!parent || parent.kind !== 'class') fail(`\`${node.name}\` extends \`${node.parent}\`, which is ${parent ? 'not a class' : 'not declared'}`, node.loc);
    if (through.includes(node.name)) fail(`\`${node.name}\` extends itself`, node.loc);
    if (cfg.inheritance === 'marked' && !parent.open) fail(`\`${node.parent}\` cannot be extended: it is not marked \`open\``, node.loc);
    return [...fieldsOf(parent, [...through, node.name]), ...node.fields];
  }

  const once = (fields, owner, loc) => { const twice = fields.find((f, i) => fields.findIndex((g) => g.name === f.name) < i); if (twice) fail(`\`${owner}\` has two fields called \`${twice.name}\``, loc); };
  /** Whether a shape is a type that exists, and has the fields of that. */
  const isType = (node, v) => listsTypes(cfg) && node.variants.length > 1 && !v.fields.length && v.name !== node.name && types.has(v.name);
  const oneShape = (type) => type.kind !== 'adt' || (type.variants.length === 1 && type.variants[0].name === type.name);
  for (const node of types.values()) {
    if (node.kind !== 'adt') {
      const fields = fieldsOf(node);
      once(fields, node.name, node.loc);
      ctors.set(node.name, { name: node.name, kind: node.kind, type: node, fields });
      continue;
    }
    const others = node.distinct ? [] : node.variants.filter((v) => isType(node, v));
    for (const { name } of others) {
      const type = types.get(name);
      if (!oneShape(type)) fail(`\`${name}\` has several variants itself. List those in \`${node.name}\``, node.loc);
      if (type.typeParams?.length) fail(`\`${name}\` is generic, so it cannot be a variant of \`${node.name}\``, node.loc);
    }
    const number = !node.distinct && listsTypes(cfg) && node.variants.length > 1 && node.variants.find((v) => !v.fields.length && known.has(v.name) && !types.has(v.name));
    if (number) fail(`only types you declare can be variants, because a pattern has to tell them apart. Wrap \`${number.name}\` in a variant of its own, like \`Value(${cfg.typeSyntax === 'prefix' ? `${number.name} value` : `value: ${number.name}`})\``, node.loc);
    if (!node.distinct && !node.fromC && !others.length && node.variants.every((v) => !v.fields.length && v.name !== node.name && (known.has(v.name) || types.has(v.name)))) notShapes(node);
    for (const [order, v] of node.variants.entries()) {
      if (others.includes(v)) continue;
      once(v.fields, v.name, node.loc);
      const other = ctors.get(v.name) ?? (types.get(v.name)?.kind !== 'adt' && types.has(v.name) ? { type: types.get(v.name) } : null);
      if (other) fail(other.type === node ? `\`${node.name}\` has two variants called \`${v.name}\`` : `\`${v.name}\` is the name of ${other.type.name === v.name ? 'a type' : `a variant of \`${other.type.name}\``} already`, node.loc);
      ctors.set(v.name, { name: v.name, kind: 'adt', type: node, fields: v.fields, distinct: node.distinct, order });
    }
  }

  /** `type UserId = Int` looks like a second name for a type, and would be something else. */
  function notShapes(node) {
    const names = node.variants.map((v) => v.name);
    if (names.length > 1) fail(`${listed(names)} are types, and not variants of \`${node.name}\`. Give each variant a name of its own, with the type inside`, node.loc);
    const words = applies('typeAlias', cfg) ? { alias: ['alias'], distinct: ['newtype'], both: ['alias', 'newtype'], none: [] }[cfg.typeAlias] : [];
    const how = words.map((w) => (cfg.blocks === 'sexpr' ? `\`(${w} ${node.name} ${names[0]})\`` : `\`${w} ${node.name} = ${names[0]}\``)).join(' or ');
    fail(`\`${names[0]}\` is a type, and not a variant of \`${node.name}\`. ${how ? `To give it another name, write ${how}` : `Every type in ${cfg.name} has one name`}`, node.loc);
  }

  // ---- functions that types have in common
  const impls = new Map(); // the types that have a trait, and where that is written
  if (hasTraits(cfg)) for (const node of nodes) if (node.type === 'TraitDecl') isTrait(node);
  if (hasTraits(cfg)) for (const node of nodes) if (node.type === 'ImplDecl') isImpl(node);

  function isTrait(node) {
    const { name, methods, loc } = node;
    if (known.has(name) || Object.hasOwn(ABILITIES, name)) fail(`\`${name}\` is built into ${cfg.name}`, loc);
    if (types.has(name) || aliases.has(name) || impls.has(name)) fail(`\`${name}\` is declared twice`, loc);
    if (!methods.length) fail(`\`${name}\` lists no functions`, loc);
    impls.set(name, new Map());
    methods.forEach((m, i) => {
      const what = `\`${name}.${m.name}\``;
      if (methods.findIndex((x) => x.name === m.name) < i) fail(`\`${name}\` lists \`${m.name}\` twice`, m.loc);
      if (m.vis) fail(`the functions of a trait are as visible as \`${name}\`, so \`${m.name}\` has no visibility of its own`, m.loc);
      if (m.typeParams?.length) fail(`${what} has no type parameters: a trait is only generic over \`Self\``, m.loc);
      for (const p of m.params) {
        if (p.name === 'self') fail(`values have no methods in ${cfg.name}. Give this parameter a name, and the type \`Self\``, m.loc);
        if (p.default) fail(`parameters of a trait have no default values`, m.loc);
        if (!p.ann) fail(`\`${p.name}\` in ${what} needs a type`, m.loc);
      }
      if (!m.params.some((p) => p.ann.name === 'Self' && !p.ann.nullable)) fail(`${what} needs a parameter of type \`Self\`: that is what decides which impl runs`, m.loc);
    });
  }

  function isImpl(node) {
    const { trait, target, typeParams = [], methods, loc } = node;
    if (!trait) fail(`a function of one type stands on its own in ${cfg.name}. An impl belongs to a trait: ${cfg.blocks === 'sexpr' ? `(impl Trait for ${target} ...)` : `\`impl Trait for ${target}\``}`, loc);
    const asked = nodes.find((n) => n.type === 'TraitDecl' && n.name === trait);
    if (!asked) fail(`there is no trait called \`${trait}\``, loc);
    if (aliases.has(target)) fail(`\`${target}\` is another name for a type. Write the impl for the type itself`, loc);
    if (!types.has(target) && !(known.has(target) && !NO_IMPL.has(target))) fail(known.has(target) || nodes.some((n) => n.name === target && n.type.endsWith('Decl')) ? `\`${target}\` cannot have a trait: only types of data can` : `there is no type called \`${target}\``, loc);
    if (cfg.generics !== 'none') {
      const takes = types.has(target) ? types.get(target).typeParams?.length ?? 0 : HOLDS[target] ?? 0;
      if (takes !== typeParams.length) fail(`\`${target}\` takes ${takes || 'no'} type${takes === 1 ? '' : 's'}, not ${typeParams.length}${takes ? `. An impl is for all of them, so give ${takes === 1 ? 'it a name' : 'them names'}, like \`T\`` : ''}`, loc);
      const taken = typeParams.find((p) => known.has(p.name) || types.has(p.name) || aliases.has(p.name) || p.name === 'Self');
      if (taken) fail(`an impl is for every \`${target}\`, so what it holds has a name of its own, like \`T\`. \`${taken.name}\` is a type`, loc);
    }
    const others = impls.get(trait);
    if (others.has(target)) fail(`\`${target}\` has two impls of \`${trait}\``, loc);
    others.set(target, node);
    for (const m of methods) {
      const own = asked.methods.find((x) => x.name === m.name);
      if (!own) fail(`\`${trait}\` has no \`${m.name}\`. It lists ${listed(asked.methods.map((x) => x.name))}`, m.loc);
      if (methods.find((x) => x.name === m.name) !== m) fail(`\`${m.name}\` is defined twice`, m.loc);
      if (m.vis) fail(`the functions of a trait are as visible as \`${trait}\`, so \`${m.name}\` has no visibility of its own`, m.loc);
      if (m.typeParams?.length) fail(`\`${m.name}\` has no type parameters in \`${trait}\``, m.loc);
      if (m.params.some((p) => p.default)) fail('parameters of a trait have no default values', m.loc);
      const [want, got] = [own.params.length, m.params.length];
      if (want !== got) fail(`\`${m.name}\` takes ${want} argument${want === 1 ? '' : 's'} in \`${trait}\`, and ${got} in \`${target}\``, m.loc);
      if (Boolean(own.async) !== Boolean(m.async)) fail(`\`${trait}.${m.name}\` is ${own.async ? 'async' : 'not async'}, so this has to be the same`, m.loc);
    }
    const missing = asked.methods.filter((x) => !methods.some((m) => m.name === x.name)).map((x) => x.name);
    if (missing.length) fail(`\`${target}\` is no \`${trait}\` yet: it has no ${listed(missing)}`, loc);
  }

  // A value that is a shape of several types has to know which impl is meant.
  for (const [trait, have] of impls) {
    const by = new Map();
    for (const node of types.values()) {
      if (!have.has(node.name) || node.kind !== 'adt') continue;
      for (const v of node.variants) {
        if (!isType(node, v)) continue;
        const other = have.has(v.name) ? v.name : by.get(v.name);
        if (other) fail(`\`${v.name}\` is a variant of \`${node.name}\`, and both \`${node.name}\` and \`${other}\` have an impl of \`${trait}\`. One of them is enough`, have.get(node.name).loc);
        by.set(v.name, node.name);
      }
    }
  }

  /** An impl whose functions have the types the trait gives them. */
  function complete(node) {
    const self = { name: node.target, args: (node.typeParams ?? []).map((p) => ({ name: p.name, args: [] })) };
    const put = (t) => (!t ? null : t.name === 'Self' ? { ...self, ...(t.nullable && { nullable: true }), ...(t.borrow && { borrow: true }) } : { ...t, ...(t.args && { args: t.args.map(put) }) });
    const typed = (t, loc) => put(expand(t, loc));
    const asked = nodes.find((n) => n.type === 'TraitDecl' && n.name === node.trait);
    return { ...node, methods: node.methods.map((m) => {
      const own = asked.methods.find((x) => x.name === m.name);
      const as = (mine, theirs, what) => {
        const want = typed(theirs, own.loc);
        if (mine && !sameType(typed(mine, m.loc), want)) fail(`${what} is ${want ? printType(want, cfg) : 'nothing'} in \`${node.trait}\`, not ${printType(typed(mine, m.loc), cfg)}. An impl can leave its types out`, m.loc);
        return want;
      };
      return { ...m, params: m.params.map((p, i) => ({ ...p, ann: as(p.ann, own.params[i].ann, `\`${own.params[i].name}\``) })), ret: as(m.ret, own.ret, `what \`${m.name}\` gives`) };
    }) };
  }

  // ---- what types have in common
  const promised = new Map(nodes.filter((n) => n.type === 'TraitDecl').map((n) => [n.name, n]));
  const kept = new Map();
  for (const node of nodes) if (node.methods && node.type !== 'TraitDecl') kept.set(node.target ?? node.name, [...(kept.get(node.target ?? node.name) ?? []), ...node.methods]);
  const has = (type, name) => { for (let t = types.get(type); t; t = types.get(t.parent)) { const m = kept.get(t.name)?.find((x) => x.name === name); if (m) return m; } return null; };
  const inputs = (m) => m.params.filter((p) => p.name !== 'self').length;
  for (const node of nodes) {
    const type = hasTraits(cfg) ? null : node.type === 'ImplDecl' ? node.target : node.type === 'TypeDecl' ? node.name : null;
    for (const name of type && types.has(type) ? node.traits ?? (node.trait ? [node.trait] : []) : []) {
      const word = traitWord(cfg);
      const trait = promised.get(name);
      if (!trait) fail(`there is no ${word} called \`${name}\``, node.loc);
      const missing = trait.methods.filter((m) => !has(type, m.name)).map((m) => m.name);
      if (missing.length) fail(`\`${type}\` is no \`${name}\` yet: it has no ${listed(missing)}`, node.loc);
      const other = trait.methods.find((m) => inputs(m) !== inputs(has(type, m.name)));
      if (other) fail(`\`${other.name}\` takes ${inputs(other)} argument${inputs(other) === 1 ? '' : 's'} in \`${name}\`, and ${inputs(has(type, other.name))} in \`${type}\``, has(type, other.name).loc);
    }
  }

  // ---- values
  /** A type nobody outside its module can name has shapes nobody can use there. */
  function reached({ name, type }, from, loc) {
    if (type.hidden && from && type.home !== from) fail(`\`${name}\` belongs to \`${type.name}\`, which is private to module \`${type.home}\``, loc);
  }

  function made(node, c, args) {
    const { loc, from } = node;
    reached(c, from, loc);
    const how = c.kind === 'class' ? newWord(cfg) : 'none';
    if ((node.made ?? 'none') !== how) fail(how === 'none' ? `\`${c.name}\` is no class, so it is made as \`${madeLike(c, cfg)}\`` : `objects of \`${c.name}\` are made with \`${madeLike(c, cfg)}\``, loc);
    const named = args.filter((a) => a.name);
    if (c.distinct && named.length) fail(`\`${c.name}\` wraps one value: write \`${madeLike(c, cfg)}\``, loc);
    if (args.length && !c.distinct && (byName ? named.length < args.length && (named.length || !inOrder(c, cfg)) : named.length && cfg.callStyle !== 'named')) fail(`the fields of \`${c.name}\` are given ${byName ? 'by name' : 'in order'}, like \`${madeLike(c, cfg)}\``, loc);
    const hidden = hiddenField(c.type, null, from, cfg);
    if (hidden) fail(`${hidden}. Call a function of that module to get one`, loc);
    for (const a of named) { const why = hiddenField(c.type, c.fields.find((f) => f.name === a.name), from, cfg); if (why) fail(why, loc); }
    const places = named.length ? null : args.length;
    const missing = c.fields.filter((f, i) => (places === null ? !args.some((a) => a.name === f.name) : i >= places));
    const shut = missing.find((f) => !f.default && hiddenField(c.type, f, from, cfg)) ?? (places ? c.fields.slice(0, places).find((f) => hiddenField(c.type, f, from, cfg)) : null);
    if (shut) fail(`only module \`${c.type.home}\` can construct \`${c.name}\`, because \`${shut.name}\` is private there`, loc);
    if (!missing.length || missing.some((f) => !f.default) || (!args.length && !c.fields.length)) return null;
    const all = places === null ? args : args.map((a, i) => ({ ...a, name: c.fields[i].name }));
    return { type: 'Construct', name: c.name, args: [...all, ...missing.map((f) => ({ name: f.name, value: { type: 'Default', value: f.default, loc } }))], loc };
  }

  /** Brings the fields of every pattern in the order they are declared in. */
  const pattern = (p) => mapPattern(p, (x) => {
    if (!x.among) return ordered(x);
    // One of these shapes is meant. What cannot be written like this is none of them.
    const fits = [], wrong = [];
    for (const name of x.among) try { fits.push(ordered({ ...x, name })); } catch (e) { if (!(e instanceof PLError)) throw e; wrong.push(e); }
    if (!fits.length) throw wrong[0];
    return fits.length > 1 ? { ...fits[0], among: fits.map(({ among, ...one }) => one) } : { ...fits[0], among: undefined };
  });
  const ordered = (x) => {
    if (x.type !== 'PCtor') return x;
    const c = ctors.get(x.name);
    const { fields, open, ...rest } = x;
    if (!c) {
      if (fields) fail(`\`${x.name}\` is no type with named fields${/^(Some|Ok|Err)$/.test(x.name) ? '' : '. The arguments of a message are destructured in order'}`, x.loc);
      return x;
    }
    reached(c, x.from, x.loc);
    const like = () => madeLike(c, cfg, true);
    if (c.distinct ? fields : !byName && fields) fail(`\`${c.name}\` is destructured in order, like \`${like()}\``, x.loc);
    if (x.args?.length && inOrder(c, cfg) && x.args.length !== c.fields.length) fail(`\`${c.name}\` has ${c.fields.length} field${c.fields.length === 1 ? '' : 's'}, got ${x.args.length}`, x.loc);
    if (!inOrder(c, cfg) && x.args?.length) fail(`\`${c.name}\` is destructured by name, like \`${like()}\``, x.loc);
    const marked = byName && !c.distinct && cfg.fieldRest === 'marked';
    const rested = cfg.blocks === 'sexpr' ? `(${c.name} ..)` : style === 'braces' ? `${c.name} { .. }` : `${c.name}(..)`;
    if (marked && !fields && !x.args?.length && c.fields.length) fail(`\`${c.name}\` has fields: write \`${rested}\` if they do not matter`, x.loc);
    const uses = fields ?? (x.args ?? []).map((q, i) => ({ name: c.fields[i]?.name, pattern: q })).filter((f) => f.pattern.type !== 'PWild');
    for (const { name } of fields ?? []) if (!c.fields.some((f) => f.name === name)) fail(`${c.name} has no field \`${name}\``, x.loc);
    for (const { name } of uses) { const why = hiddenField(c.type, c.fields.find((f) => f.name === name), x.from, cfg); if (why) fail(why, x.loc); }
    if (!fields) return rest;
    once(fields, `this pattern`, x.loc);
    const left = c.fields.filter((f) => !fields.some((g) => g.name === f.name)).map((f) => f.name);
    if (marked && left.length && !open) fail(`this leaves out ${listed(left)}: end with \`..\` if that is meant`, x.loc);
    const args = c.fields.map((f) => fields.find((g) => g.name === f.name)?.pattern ?? { type: 'PWild' });
    return { ...rest, args: args.every((a) => a.type === 'PWild') ? [] : args };
  };

  /** Every shape a value can have if it can look like one of these, whose types nobody knows yet. */
  function shapesLike(_, found) {
    if (!found.length) return null;
    const [{ key, parts }] = found;
    const c = ctors.get(key);
    if (c) return (c.kind === 'adt' ? c.type.variants : [{ name: key, fields: c.fields }]).map((v) => ({ key: v.name, types: v.fields.map(() => null) }));
    const pair = [['Some', 'None'], ['Ok', 'Err'], ['true', 'false']].find((names) => names.includes(key));
    if (pair) return pair.map((name) => ({ key: name, types: found.find((f) => f.key === name)?.parts.map(() => null) ?? [] }));
    if (key === 'tuple') return [{ key, types: parts.map(() => null) }];
    return ['item', 'empty'].includes(key) ? [{ key: 'empty', types: [] }, { key: 'item', types: [null, null] }] : null;
  }

  /** A binding has no other branch, so its pattern has to fit whatever comes. */
  function fitsAlways(p) {
    if (p.type === 'PBind' || p.type === 'PWild') return;
    if (p.type === 'PWhole') { fitsAlways(p.pattern); return; }
    if (p.type === 'PTuple') { p.items.forEach(fitsAlways); return; }
    // Together, the sides of an `or` can cover everything.
    if (p.type === 'POr' && !uncovered(eachWay([p]), [null], shapesLike).length) return;
    const c = p.type === 'PCtor' ? ctors.get(p.name) : null;
    if (!c) fail(`this may not fit, and a binding has no other branch: use \`${cfg.matching === 'if_only' ? 'a function with multiple clauses' : cfg.matching === 'switch' && cfg.blocks !== 'sexpr' ? 'switch' : cfg.matching === 'switch' ? 'case' : 'match'}\``, p.loc);
    if (c.kind === 'adt' && c.type.variants.length > 1) fail(`\`${p.name}\` is one of ${c.type.variants.length} variants of \`${c.type.name}\`, so this may not fit. A binding has no other branch`, p.loc);
    p.args.forEach(fitsAlways);
  }

  function adapt(node) {
    if (Array.isArray(node)) return node.map(adapt);
    if (!node || typeof node !== 'object' || node.k) return node;
    const out = {};
    for (const [key, value] of Object.entries(node)) {
      if (key === 'loc') out[key] = value;
      else if (holdsType(node, key) && value?.name) out[key] = expand(value, node.loc);
      else if (key === 'pattern' && value) out[key] = pattern(value);
      else if (key === 'patterns') out[key] = value.map(pattern);
      // What a message is called says nothing about the shapes of a type.
      else if (key === 'message' && checksMessages(cfg) && (node.type === 'Tell' || node.type === 'Ask') && value.args) out[key] = { ...value, args: adapt(value.args) };
      else out[key] = adapt(value);
    }
    switch (node.type) {
      case 'TypeDecl': return { ...out, ...(node.variants && { variants: out.variants.map((v, i) => (!node.distinct && isType(node, node.variants[i]) ? { ...v, of: true, fields: adapt(ctors.get(v.name).fields) } : v)) }), ...(node.kind !== 'adt' && { whole: ctors.get(node.name).fields.map((f) => ({ ...f, ann: expand(f.ann, node.loc) })) }) };
      case 'ImplDecl': return hasTraits(cfg) ? complete(out) : out;
      case 'Let': if (out.pattern) fitsAlways(out.pattern); return out;
      case 'Construct': { const c = ctors.get(node.name); return (c && made(out, c, out.args)) ?? noClass(out, c); }
      case 'Call': { const c = node.callee.type === 'Ident' ? ctors.get(node.callee.name) : null; return (c && made({ ...out, from: node.from ?? node.callee.from }, c, out.args.map((value) => ({ value })))) ?? out; }
      case 'Update': {
        const c = node.ctor && ctors.get(node.ctor);
        if (c && (node.made ?? 'none') !== (c.kind === 'class' ? newWord(cfg) : 'none')) fail(`objects of \`${c.name}\` are made with \`${madeLike(c, cfg)}\``, node.loc);
        return out;
      }
      case 'Tell': case 'Ask':
        if (node.message.type === 'Construct' && (checksMessages(cfg) || !ctors.has(node.message.name))) fail(`what a message carries is given in order: ${cfg.blocks === 'sexpr' ? `(${node.message.name} ...)` : `${node.message.name}(...)`}`, node.message.loc);
        return out;
      // An alias leads to the type itself. Nothing says yet what its parameters are.
      case 'FieldAlone': return { ...out, of: aliases.has(node.of) ? expand({ name: node.of, args: aliases.get(node.of).typeParams?.map(() => null) }, node.loc).name : node.of };
      default: return out;
    }
  }

  function noClass(node, c) {
    if (!c && node.made) fail(`\`${node.name}\` is not a class`, node.loc);
    return node;
  }

  return { adapt };
}
