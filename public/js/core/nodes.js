import { endsWithState, repliesAnytime, setsNextState, callsRegistries, concatOp, constructStyle, joinAddress, marksFields, newWord } from './lexer.js';
import { namesNodes, checksMessages, hasTypes } from './schema.js';
import { builtin, onlyFunctions } from './builtins.js';
import { canonicalName } from './naming.js';

/** Builders for the syntax trees of generated programs, and the passes that adapt them to a language. */

export const N = (type, props = {}) => ({ type, ...props });
export const id = (name) => N('Ident', { name });
/** A function of the library that several modules have, and the module that is meant. */
export const of = (module, name) => N('Ident', { name, of: module });
export const num = (value) => N('Num', { value });
export const str = (value) => N('Str', { value });
export const nil = () => N('Null');
export const list = (...items) => N('List', { items });
/** Joins texts or lists. */
export const joinTwo = (cfg, left, right) => N('Binary', { op: concatOp(cfg), left, right });
/** A value of a declared type, by the names of its fields. Those that are null have a default value. */
export const make = (name, fields) => N('Construct', { name, args: Object.entries(fields).filter(([, value]) => value).map(([field, value]) => ({ name: field, value })) });
export const tuple = (...items) => N('Tuple', { items });
export const call = (callee, ...args) => N('Call', { callee: typeof callee === 'string' ? id(callee) : callee, args });
export const method = (object, name, ...args) => N('MethodCall', { object, name, args });
/** Says that a method belongs to a Result, where an Option has one with the same name. */
export const onResult = (node) => ({ ...node, of: 'results' });
export const field = (object, name) => N('Field', { object, name });
export const bin = (op, left, right) => N('Binary', { op, left, right });
/** A function without a name: one value, or a list of statements that ends with one. */
export const lambda = (params, body) => N('Lambda', { params, body: Array.isArray(body) ? N('Block', { body }) : body });
export const pipe = (left, ...stages) => stages.reduce((l, right) => N('Pipe', { left: l, right }), left);
export const ret = (value) => N('Return', { value });
export const iff = (cond, then, otherwise = null) => N('If', { cond, then, else: otherwise });
export const match = (subject, ...arms) => N('Match', { subject, arms: arms.map(([pattern, ...body]) => ({ pattern, body })) });
export const print = (...args) => call('print', ...args);
export const comment = (text) => N('Comment', { text });
/** A comment that describes the declaration below it. */
export const doc = (text, more) => N('Comment', { text, doc: true, ...more });
/** A comment that describes the whole file. */
export const moduleDoc = (text) => N('Comment', { text, module: true });
/** Marks a value that is text already, so it needs no str(...). */
export const asText = (node) => ({ ...node, text: true });
/** Text with values in it: strings are text, nodes are values. */
export const text = (...parts) => N('Template', { parts: parts.map((p) => (typeof p === 'string' ? str(p) : p)) });

export const pLit = (value) => N('PLiteral', { value });
export const pBind = (name) => N('PBind', { name });
/** A name for the whole value, next to a pattern that takes it apart. */
export const pWhole = (pattern, name) => N('PWhole', { pattern, name });
/** One of several patterns, with the same names in each. */
export const pOr = (...items) => N('POr', { items });
export const pWild = () => N('PWild');
export const pCtor = (name, ...args) => N('PCtor', { name, args });
/** The shape of a declared type, with a pattern for each of its fields: `{ x: pBind('a') }`. `rest` leaves out the others. */
export const pFields = (name, fields, open = false) => N('PCtor', { name, fields: Object.entries(fields).map(([field, pattern]) => ({ name: field, pattern })), ...(open && { open }) });
/** `@json.Name("userName")`, before a type, a shape or a field. */
export const note = (name, ...args) => { const [last, module = null] = name.split('.').reverse(); return { module, name: last, args }; };
/** Known text or bytes around one open part. */
export const pJoin = (before, part, after = null) => N('PJoin', { before, after, items: [part] });
/** Whether a part of some bytes is a Float, in 4 or 8 bytes. */
export const isFloatUnit = (unit) => unit?.name === 'F32' || unit?.name === 'F64';

/** How a part of some bytes is stored: `U16`, `Little(U16)`, `F32`, `Bits(4)` or `Bytes(size)`. */
export const unit = (name, size = null, little = false) => ({ name, size, little });
/** Parts of bytes, each as `[part, unit]`. */
export const pBytes = (parts, rest = null) => N('PBytes', { items: parts.map(([p]) => p), units: parts.map(([, u]) => u), rest });
export const packed = (parts, rest = null) => N('Packed', { items: parts.map(([x]) => x), units: parts.map(([, u]) => u), rest });
export const pList = (items, rest = null) => N('PList', { items, rest });

export const T = (name, ...args) => ({ name, args });
export const tInt = T('Int'), tString = T('String');
export const tTuple = (...args) => ({ name: 'Tuple', args });

export const letb = (name, value, ann, mutable = false) => N('Let', { names: [name], mutable, ann, value });
export const letMany = (names, value) => N('Let', { names, mutable: false, ann: null, value });
export const param = (name, ann, borrow = false) => ({ name, ann, borrow });
export const fn = (name, params, retType, body, extra = {}) => N('Fn', { name, vis: 'priv', async: false, params, ret: retType, body, ...extra });

/** A function with one version per case: `[patterns, value, condition]`. */
export const versions = (name, params, retType, arms, extra) => fn(name, params, retType, [N('Versions', { name, arms: arms.map(([patterns, body, when = null]) => ({ patterns, when, body: [body] })) })], extra);

/** How a handler changes one part of the state, at its end. */
export const changeState = (cfg, name, value) => (endsWithState(cfg) ? N('Finish', { value: null, changes: [{ name, value }] })
  : setsNextState(cfg) ? N('Next', { name, value }) : N('Assign', { target: id(name), value }));

/**
 * Rewrites tail expressions for languages with explicit returns. In an implicit
 * language the tree is returned untouched.
 */
function lowerTail(body, cfg) {
  if (cfg.returnStyle === 'implicit' || !body?.length) return body;
  const last = body[body.length - 1];
  const head = body.slice(0, -1);
  if (['Return', 'Throw', 'Reply', 'Finish', 'Stop'].includes(last.type)) return body;
  if (last.type === 'Using') return [...head, { ...last, body: lowerTail(last.body, cfg) }];
  if (last.type === 'If') return [...head, { ...last, then: lowerTail(last.then, cfg), else: Array.isArray(last.else) ? lowerTail(last.else, cfg) : last.else && lowerTail([last.else], cfg)[0] }];
  if (last.type === 'Versions') return [...head, { ...last, arms: last.arms.map((a) => ({ ...a, body: lowerTail(a.body, cfg) })) }];
  if (last.type === 'Match' && cfg.matching === 'switch') return [...head, { ...last, arms: last.arms.map((a) => ({ ...a, body: lowerTail(a.body, cfg) })) }];
  return [...head, ret(last)];
}

const lowerFn = (f, cfg) => (f.ret && f.body ? { ...f, body: lowerTail(f.body, cfg) } : f);

/** Drops annotations the configured type system would not write. */
function applyTypes(body, cfg) {
  const on = hasTypes(cfg);
  const signature = (f) => on && (f.vis !== 'priv' || cfg.inference === 'explicit' || (cfg.typing === 'static' && cfg.inference !== 'full'));
  const visit = (node, inTyped) => {
    if (Array.isArray(node)) return node.map((n) => visit(n, inTyped));
    if (!node || typeof node !== 'object' || node.k) return node;
    const out = {};
    for (const [k, v] of Object.entries(node)) out[k] = k === 'ann' || k === 'ret' ? v : visit(v, inTyped);
    if (node.type === 'Fn' || node.type === 'Handler') {
      const typed = signature(node);
      if (node.bare) { out.returns = Boolean(node.ret); out.params = node.params.map((p) => ({ ...p, ann: null })); out.ret = null; return out; }
      out.returns = Boolean(node.ret) && !(node.type === 'Handler' && repliesAnytime(cfg));
      out.params = node.params.map((p) => ({ ...p, ann: typed ? p.ann : null, borrow: p.borrow }));
      out.ret = typed && cfg.returnArrow !== 'none' ? node.ret : null;
    } else if (node.type === 'SupervisorDecl') {
      out.params = node.params.map((p) => ({ ...p, ann: on ? p.ann : null }));
    } else if (node.type === 'RegistryDecl') { out.ann = on && checksMessages(cfg) ? node.ann : null; out.across = node.across && namesNodes(cfg); }
    else if (node.type === 'ActorDecl') {
      out.messages = checksMessages(cfg) ? (node.messages ?? []).map((m) => ({ ...m, params: m.params.map((p) => ({ ...p, ann: on ? p.ann : null })) })) : [];
    } else if (node.type === 'ProtocolDecl') {
      out.messages = node.messages.map((m) => ({ ...m, ret: cfg.returnArrow !== 'none' ? m.ret : null }));
    } else if (node.type === 'ServerDecl') {
      out.params = node.params.map((p) => ({ ...p, ann: on ? p.ann : null }));
      out.state = out.state.map((v, i) => ({ ...v, ann: on ? node.state[i].ann : null }));
    } else if (node.type === 'Lambda' && node.body.type === 'Block') out.body.body = lowerTail(out.body.body, cfg);
    else if (node.type === 'Let') out.ann = on && cfg.inference === 'explicit' ? node.ann : null;
    else if (node.type === 'TypeDecl') {
      const strip = ({ mutable, ...f }) => ({ ...f, ann: on || node.distinct ? f.ann : null, vis: cfg.fieldPrivacy === 'each' ? f.vis ?? 'pub' : null, ...(mutable && marksFields(cfg) && { mutable }), ...(f.default && cfg.fieldDefaults !== 'on' && { default: undefined }) });
      if (node.fields) out.fields = node.fields.map(strip);
      if (node.variants) out.variants = node.variants.map((v) => ({ ...v, fields: v.fields.map(strip) }));
    }
    return out;
  };
  return visit(body);
}

function lowerReturns(body, cfg) {
  return body.map((node) => {
    if (node.type === 'Fn') return lowerFn(node, cfg);
    if (node.handlers) return { ...node, handlers: node.handlers.map((m) => (!repliesAnytime(cfg) ? lowerFn(m, cfg) : m)) };
    if (node.methods) return { ...node, methods: node.methods.map((m) => lowerFn(m, cfg)) };
    return node;
  });
}

/** Objects of a class are made with a word of their own in some languages, and patterns are in order in others. */
function applyShapes(body, cfg) {
  const classes = new Set(body.filter((n) => n.type === 'TypeDecl' && n.kind === 'class').map((n) => n.name));
  const how = newWord(cfg);
  const visit = (node) => {
    if (Array.isArray(node)) return node.map(visit);
    if (!node || typeof node !== 'object' || node.k) return node;
    const out = Object.fromEntries(Object.entries(node).map(([key, value]) => [key, visit(value)]));
    if (how !== 'none' && (node.type === 'Construct' || node.type === 'Update') && classes.has(node.name ?? node.ctor)) out.made = how;
    if (node.type === 'PCtor' && node.fields) {
      if (constructStyle(cfg) === 'order') return { type: 'PCtor', name: node.name, args: out.fields.map((f) => f.pattern) };
      // By name, fields that do not matter are left out.
      const used = out.fields.filter((f) => f.pattern.type !== 'PWild');
      return { ...out, fields: used, ...(used.length < out.fields.length && { open: true }) };
    }
    return out;
  };
  return visit(body);
}

/** Writes `list.length()` as `length(list)` where the library has no methods. Those of the program stay. */
function applyCalls(body, cfg) {
  if (!onlyFunctions(cfg)) return body;
  const own = new Set(body.flatMap((n) => n.methods ?? []).map((m) => m.name));
  const visit = (node) => {
    if (Array.isArray(node)) return node.map(visit);
    if (!node || typeof node !== 'object' || node.k) return node;
    const out = Object.fromEntries(Object.entries(node).map(([key, value]) => [key, visit(value)]));
    if (node.type !== 'MethodCall' || own.has(node.name) || !builtin(canonicalName(node.name), cfg)) return out;
    return N('Call', { callee: N('Ident', { name: node.name, ...(node.of && { of: node.of }) }), args: [out.object, ...out.args] });
  };
  return visit(body);
}

/** Applies the config's return style and annotation rules to freshly built nodes. */
export const finishProgram = (body, cfg) => ({ type: 'Program', body: applyCalls(applyShapes(applyTypes(lowerReturns(body, cfg), cfg), cfg), cfg) });

/** The type of whatever leads to an actor, as detailed as the language has it. */
export const leadsTo = (cfg, actor) => {
  const checked = checksMessages(cfg);
  if (cfg.actorAddress === 'registry') return checked ? T('Address', T(actor)) : T(callsRegistries(cfg) ? 'Address' : 'String');
  return cfg.actorAddress === 'pid' && !checked ? T('Pid') : T(cfg.actorAddress === 'pid' ? 'Pid' : 'Ref', T(actor));
};

/** The address of a name in a registry. */
export const addressIn = (cfg, registry, name) => (callsRegistries(cfg) ? call(registry, str(name)) : str(joinAddress(name, registry, cfg)));

/** `as` is a registered name, or an expression for an address in a registry. */
export const spawn = (value, as, under) => N('Spawn', { value, ...(as && { [typeof as === 'string' ? 'as' : 'address']: as }), ...(under && { under }) });
export const child = (value, as, restart = 'permanent') => ({ ...spawn(value, as), type: 'Child', restart });
export const supervisor = (name, strategy, children, extra = {}) => N('SupervisorDecl', { name, vis: 'pub', params: [], strategy, limit: null, children, ...extra });
export const tell = (target, message) => N('Tell', { target, message });
export const handler = (kind, name, params, retType, body) => N('Handler', { kind, name, vis: 'pub', params, ret: retType, body });

/** An import, and calls into the module written the way that import allows. */
export function importing(cfg, ref, module, ...names) {
  const how = { qualified: {}, named: { names }, open: { open: true } }[cfg.importStyle];
  return {
    node: N('Import', { ref, ...how }),
    use: (name, ...args) => N('Call', { callee: cfg.importStyle === 'qualified' ? N('Path', { module, name }) : id(name), args }),
  };
}

/** The builders as one object, for modules that write small programs. */
export const build = { N, T, make, joinTwo, pFields, id, num, str, nil, list, tuple, call, method, field, bin, lambda, pipe, iff, match, print, comment, letb, letMany, param, fn, versions, leadsTo, addressIn, spawn, tell, handler, child, supervisor, ret, pCtor, pBind, pLit, pWild, pWhole, pOr, pJoin, pBytes, packed, unit, note, pList, doc, moduleDoc, text };
