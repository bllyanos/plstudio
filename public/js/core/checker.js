import { isFloatUnit, leadsTo } from './nodes.js';
import { sayActor, LOOP_ITEM, hasServices, hasFieldValues, writesHtml, repliesLater, runsStart, givesTasks, sharesTables, applies, checksMessages, hasNotes, hasTraits, hasTypes, readsTypes, saysVoid } from './schema.js';
import { canonicalName, convertName } from './naming.js';
import { PLError, foreignWordHint } from './errors.js';
import { asFunction, builtin, byteType, characterType, inModules, onlyFunctions } from './builtins.js';
import { conversion, externMessage, fixedField, heldBy, immutableMessage, joinHint, movedMessage, movesData, noAccess, noBytes, rebindMessage, stateMessage } from './interpreter.js';
import { notHere, problemsOf } from './c.js';
import { C_LIBRARY } from './library.js';
import { assetProblem, notWrittenOut } from './library/assets.js';
import { Float, sizeLimits } from './values.js';
import { errorWords, repliesAnytime, callsRegistries, concatOp, concatSign, constructStyle, hasChars, hasDownHandler, joinAddress, marksFields, setsNextState, sizedTypes, splitAddress } from './lexer.js';
import { hiddenField } from './shapes.js';
import { layoutOf, whyNotHere } from './html.js';
import { failingStep, holdsType, typeToString } from './ast.js';
import { LEADS, printPattern, printType } from './printer.js';
import { LIBRARY_NOTES, fieldKey, isSingle, isWrittenOut, shapeKey, shapesIn, unreadable } from './formats.js';
import { eachWay, mapPattern, patternNames, reachable, sameMessage, uncovered, versionsOf } from './patterns.js';

/** Whether the last thing this does is `io.inspect`, which gives back what somebody else has already. */
function inspects(node) {
  if (node.type === 'Pipe') return inspects(node.right);
  const name = node.type === 'Call' ? node.callee.name : node.type === 'Ident' || node.type === 'Field' || node.type === 'MethodCall' ? node.name : null;
  return /(^|\.)inspect$/.test(name ?? '');
}

/** The modules of the library with functions that only compute something. */
const ONLY_VALUES = new Set(['bytes', 'csv', 'html', 'json', 'lists', 'maps', 'math', 'options', 'paths', 'queues', 'results', 'sets', 'strings', 'urls', 'yaml']);
const isLibraryFunction = (name) => ONLY_VALUES.has(name.split('.')[0]) && name.includes('.');
const onlyComputes = (name) => isLibraryFunction(name) && !/\.(unwrap|unwrap_?err|for_?each)$/i.test(name);

/**
 * Checks a linked program before it runs, the way the configured type system would.
 * An unknown type is `null` and always passes, so only definite mistakes are
 * reported. Dynamic languages skip this step and fail while running instead.
 */
export function check(program, cfg) {
  if (cfg.typing === 'dynamic') return [];
  return new Checker(cfg).program(program);
}

const T = (name, ...args) => ({ name, args });
const CHAR = T('Char'), BYTES = T('Bytes');
const INT = T('Int'), FLOAT = T('Float'), STRING = T('String'), BOOL = T('Bool'), UNIT = T('Unit');
const NULL = T('Null');
/** The type of a whole number in the source, which fits wherever a number is expected. */
const LITERAL = { ...INT, lit: true };
const isLiteral = (node) => (node?.type === 'Num' && !(node.value instanceof Float)) || (node?.type === 'Unary' && node.op === '-' && isLiteral(node.value));
const literalValue = (node) => (node.type === 'Num' ? BigInt(node.value) : -literalValue(node.value));
/** The same type for a variable, which is no literal any more. */
const settled = (t) => (t && (t.lit || t.args?.length) ? { ...t, lit: undefined, args: (t.args ?? []).map(settled) } : t);
const bare = (t) => (t ? { ...t, borrow: false, nullable: false } : t);

/** How many types each built-in type is made of. Null means any number. */
const BUILT_IN_TYPES = { Int: 0, Float: 0, String: 0, Bool: 0, Unit: 0, Error: 0, Response: 0, File: 0, Any: 0, List: 1, Option: 1, Future: 1, Channel: 1, Ref: 1, Pid: 1, Address: 1, Result: 2, Map: 2, Tuple: null, Function: null };

/** What `T: Ord` and `T: Num` ask for. Every other ability is a trait or a parent class. */
export const ABILITIES = { Ord: { types: ['Int', 'Float', 'String'], can: 'be compared' }, Num: { types: ['Int', 'Float'], can: 'be calculated with' } };

/** Replaces type variables by what is known about them. */
function fill(t, vars) {
  if (!t) return t;
  if (vars.has(t.name)) { const known = vars.get(t.name); return known && (t.nullable || t.borrow) ? { ...known, nullable: t.nullable, borrow: t.borrow } : known; }
  return t.args?.length ? { ...t, args: t.args.map((a) => fill(a, vars)) } : t;
}
const variables = (t, out = new Set()) => { if (t) { out.add(t.name); (t.args ?? []).forEach((a) => variables(a, out)); } return out; };
const variablesIn = (t, out = new Set()) => { if (t && /^[a-z]$/.test(t.name)) out.add(t.name); (t?.args ?? []).forEach((a) => variablesIn(a, out)); return out; };
const inputs = (fn) => fn.params.filter((p) => p.name !== 'self');
/** How many arguments a function takes at least and at most. */
const counts = (fn) => [inputs(fn).findLastIndex((p) => !p.default) + 1, inputs(fn).length];
/** Functions of the library whose result says what they have to read. A store and a queue say it for later. */
const READERS = new Map([['csv.build', (t) => [t]], ['yaml.read', (t) => [t]], ['kv.read_key', () => []], ['validations.json', (t) => [t]], ['validations.form', (t) => [t]], ['kv.store', (t) => t.args.slice(1)], ['jobs.queue', (t) => t.args]]);
/** What a message can be, which is no type a program can name. */
const MESSAGE = T('message');
const MADE_OF = { Some: 'Option', None: 'Option', Ok: 'Result', Err: 'Result' };
const same = (a, b) => typeToString(a) === typeToString(b);

/** What a message about an ended actor carries. */
const DOWN = ['who', 'reason'];

class Scope {
  constructor(parent, isFunction = false) { this.vars = new Map(); this.parent = parent; this.isFunction = isFunction; }
  find(name) { for (let s = this; s; s = s.parent) { const v = s.vars.get(name); if (v) return v; } return null; }
  findLocal(name) { for (let s = this; s; s = s.parent) { const v = s.vars.get(name); if (v) return v; if (s.isFunction) return null; } return null; }
  add(name, type, mutable = false) { if (name !== '_') this.vars.set(name, { type: settled(type), mutable }); }
}

/** Whether a kind of node occurs anywhere in there. */
const uses = (value, type) => Boolean(value) && typeof value === 'object' && (value.type === type || Object.values(value).some((v) => uses(v, type)));

/**
 * What leaves a loop from within: each `break` and `continue` of its own, and what ends the whole function. Whatever
 * stands in a loop inside of it counts for that one, unless it names this loop.
 */
function leavesIn(body, label) {
  const out = [];
  const walk = (n, inner) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach((x) => walk(x, inner)); return; }
    if (['Lambda', 'Fn', 'Defer'].includes(n.type)) return;
    if (n.type === 'Break' || n.type === 'Continue') { if (n.label ? n.label === label || (!inner && n.type === 'Break') : !inner) out.push(n); return; }
    if (['Return', 'Throw', 'Stop', 'Finish'].includes(n.type) && !inner) out.push(n);
    const loops = inner || ['ForIn', 'CFor', 'While'].includes(n.type);
    for (const [key, value] of Object.entries(n)) if (key !== 'loc') walk(value, loops);
  };
  walk(body, false);
  return out;
}

class Checker {
  constructor(cfg) {
    this.cfg = cfg;
    this.errors = [];
    this.types = new Map();
    this.ctors = new Map();
    this.functions = new Map();
    this.counted = new Map(); // functions that share a name and differ in how much they take
    this.methods = new Map();
    this.traits = new Map();
    this.impls = new Map(); // for every trait, the types that have it
    this.shares = hasTraits(cfg);
    this.implemented = new Map();
    this.actors = new Set();
    this.servers = new Map();
    this.supervisors = new Map();
    this.across = []; // registries with the names of all nodes
    this.registries = new Map(); // which actor each one holds, if that is known
    this.protocols = new Map(); // the messages each actor accepts
    this.promises = new Set(); // the names of protocols: what they accept stands in `protocols`
    this.fitting = []; // pairs that are being compared, since protocols can mention each other
    this.checked = checksMessages(cfg);
    this.calls = callsRegistries(cfg);
    this.registered = new Map();
    this.server = null;
    this.fn = null;
    this.lambda = null; // the function without a name around this, if there is one
    this.lambdas = new Set();
    this.same = null; // the names of an `or` that stand on its first side already
    this.generics = new Map(); // type parameters in scope, with what they can do
    this.seen = new WeakMap(); // the type of every expression, for finding unused results
    this.lacking = new WeakSet(); // every `if` that was said to need an `else`
    this.moved = new Set();
    this.instances = new Set();
    this.reuse = applies('rebinding', cfg) ? cfg.rebinding : 'shadow';
    this.moves = movesData(cfg);
    this.byField = marksFields(cfg);
    this.numbers = new Set(['Int', 'Float', ...sizedTypes(cfg), ...(cfg.decimals === 'builtin' ? ['Decimal'] : [])]);
    this.builtIn = { ...BUILT_IN_TYPES, ...Object.fromEntries([...this.numbers].map((n) => [n, 0])), ...(hasChars(cfg) && { Char: 0 }), ...(cfg.bytesType === 'own' && { Bytes: 0 }), ...(cfg.sets === 'builtin' && { Set: 1 }), ...(givesTasks(cfg) && { Task: 1 }), ...(sharesTables(cfg) && { Table: 2, View: 2 }), ...(repliesLater(cfg) && { Caller: 1 }), ...(hasServices(cfg) && { Type: 1 }) };
    this.clashes = new WeakMap(); // branches that give different types
    this.annotations = new Map(hasNotes(cfg) ? Object.entries(LIBRARY_NOTES) : []);
    this.reads = readsTypes(cfg);
    this.toRead = new Map(); // what each `json.read` is expected to give
  }

  isNumber(t) { return this.numbers.has(t?.name); }

  /** A type as this language writes it. Parts nobody knows yet are left open. */
  say(t) {
    const whole = (x) => (x ? { ...x, args: (x.args ?? []).map(whole) } : { name: '_', args: [] });
    return printType(whole(t), this.cfg);
  }

  report(message, loc) {
    if (!this.isQuiet && this.errors.length < 20) this.errors.push(new PLError(sayActor(message, this.cfg), loc, 'check'));
    return null;
  }

  program({ all, tests }) {
    for (const node of all) this.collect(node);
    // The library was checked where it is made, so only what it declares counts here.
    const own = all.filter((n) => !n.inLibrary);
    for (const node of [...own, ...tests]) this.typeNames(node.c ?? node, new Map());
    for (const { c, ...node } of own) if (c) for (const [message, loc] of problemsOf({ ...node, c }, this.types, this.cfg, (t) => this.say(t))) this.report(message, loc);
    if (this.cfg.entryPoint === 'main' && !this.functions.has('main') && !this.functions.has('Main') && !tests.length) this.report('there is no `main` function to start with', null);
    this.mainReturns(this.functions.get('main') ?? this.functions.get('Main'));
    // Whatever else is wrong then mostly comes from a call that takes the one for the other.
    for (const n of all) if (n.type === 'RegistryDecl' && n.clash) this.report(`\`${n.name}\` is a registry, and also ${n.clash}. One of them needs another name`, n.loc);
    if (this.errors.length && all.some((n) => n.clash)) return this.errors;
    for (const node of this.across) this.leavesNode(node);
    this.findNames([own, tests]);
    const top = new Scope(null, true);
    this.top = top;
    // Its functions are only looked at to know what they read, and nobody here can change them.
    this.isQuiet = true;
    this.block(all.filter((n) => n.inLibrary && (n.type === 'Let' || n.type === 'Fn')), top);
    Object.assign(this, { isQuiet: false, lambdas: new Set() });
    this.block(own, top);
    for (const t of tests) this.block(t.body, new Scope(top, true));
    if (applies('unusedResult', this.cfg) && this.cfg.unusedResult === 'error') {
      this.unused(own, false);
      for (const t of tests) this.unused(t.body, false);
      for (const f of this.lambdas) this.unused(f.body.body, this.cfg.returnStyle === 'implicit');
    }
    if (!this.errors.length) for (const n of own) { const why = n.c && notHere(n, this.types); if (why) { this.report(why, n.loc); break; } }
    return this.errors.sort((a, b) => (a.line ?? 0) - (b.line ?? 0) || (a.col ?? 0) - (b.col ?? 0));
  }

  /** The part of a type that only means something where it is. */
  staysHere(t, seen = new Set()) {
    if (!t || t.name === 'Address') return null;
    if (['Function', 'Caller', 'Table', 'View', 'Task'].includes(t.name)) return t;
    const inside = (t.args ?? []).map((a) => this.staysHere(a, seen)).find(Boolean);
    if (inside || seen.has(t.name)) return inside;
    seen.add(t.name);
    const own = this.types.get(t.name);
    return [...(own?.fields ?? []), ...(own?.variants ?? []).flatMap((v) => v.fields)].map((f) => this.staysHere(f.ann, seen)).find(Boolean) ?? null;
  }

  /** Actors that all nodes know only take and give what means something elsewhere. */
  leavesNode({ name, ann, loc }) {
    for (const m of this.protocols.get(ann?.name) ?? []) {
      const found = [...m.params.map((p) => p.ann), m.ret].map((t) => this.staysHere(t)).find(Boolean);
      if (found) return this.report(`${ann.name} is in \`${name}\`, which is \`across nodes\`, and ${this.say(found)} cannot leave its node`, m.loc ?? loc);
    }
  }

  collect(node) {
    if (node.type === 'Fn' || (node.type === 'ExternDecl' && (node.inLibrary || node.c))) {
      const others = this.counted.get(node.name) ?? [];
      const [least, most] = counts(node);
      const twin = others.find((o) => { const [from, to] = counts(o); return this.cfg.fnClauses !== 'clauses' || (from <= most && least <= to); });
      if (twin) this.report(`\`${node.name}\` is defined twice${this.cfg.fnClauses === 'clauses' && counts(twin)[1] !== most ? ', and some calls would fit both' : ''}`, node.loc);
      this.counted.set(node.name, [...others, node]);
      this.functions.set(node.name, node);
    } else if (node.type === 'AnnotationDecl') this.annotations.set(node.name, node);
    else if (node.type === 'ExternDecl') {
      const symbol = node.symbol ?? node.name;
      if (C_LIBRARY[symbol]) this.functions.set(node.name, node);
      else this.report(externMessage(symbol), node.loc);
    } else if (node.type === 'RegistryDecl') {
      if (this.registries.has(node.name)) this.report(`the registry \`${node.name}\` is declared twice`, node.loc);
      this.registries.set(node.name, node.ann ?? null);
      if (node.across) this.across.push(node);
      if (this.checked && !node.ann && this.writesTypes) this.report(`the registry \`${node.name}\` needs a type: the actor it holds`, node.loc);
    } else if (/^(Actor|Server|Supervisor)Decl$/.test(node.type)) {
      this.actors.add(node.name);
      if (node.children) this.supervisors.set(node.name, node);
      if (node.handlers) this.servers.set(node.name, node);
      if (node.handlers) this.protocols.set(node.name, node.handlers.filter((m) => m.name !== 'Down' && !this.isStart(m, node)));
      else if (node.messages && this.checked) this.protocols.set(node.name, node.messages);
      const twice = (node.messages ?? []).find((m, i, all) => all.findIndex((x) => x.name === m.name) < i);
      if (twice) this.report(`${node.name} declares ${twice.name} twice`, twice.loc);
      const news = (node.messages ?? []).find((m) => m.name === 'Down');
      if (news) this.report('Down comes from `monitor`, so no actor has to declare it', news.loc);
    }
    else if (node.type === 'ProtocolDecl') {
      this.actors.add(node.name);
      this.promises.add(node.name);
      this.protocols.set(node.name, node.messages);
      node.messages.forEach((m, i, all) => {
        if (all.findIndex((x) => sameMessage(this.cfg, x, m)) < i) this.report(`${node.name} lists ${m.name} twice`, m.loc);
        if (m.name === 'Down') this.report('Down comes from `monitor`, so no protocol has to list it', m.loc);
        if (this.isStart(m, node)) this.report('Start runs by itself when a server starts, and nobody sends it. So no protocol lists it', m.loc);
        if (!node.inLibrary) this.needsTypes({ ...m, type: 'Message' });
      });
    }
    else if (node.type === 'ImplDecl' && this.shares) this.impls.set(node.trait, (this.impls.get(node.trait) ?? new Map()).set(node.target, node));
    else if (node.type === 'TraitDecl' && this.shares) {
      this.traits.set(node.name, node.methods);
      // From outside, a function of a trait is one that takes any type with an impl.
      for (const m of node.methods) {
        const fn = { ...m, name: `${node.name}.${m.name}`, typeParams: [{ name: 'Self', bounds: [node.name] }], ret: m.ret ?? (this.writesReturns ? UNIT : null) };
        this.functions.set(fn.name, fn);
        this.counted.set(fn.name, [fn]);
      }
    }
    else if (node.type === 'ImplDecl') { this.addMethods(node.target, node.methods); if (node.trait) this.traitsOf(node.target).add(node.trait); }
    else if (node.type === 'TraitDecl') this.traits.set(node.name, node.methods);
    else if (node.type === 'TypeDecl') {
      if (node.name === 'Address' && this.addresses) this.report(`\`Address\` is built into ${this.cfg.name}: it leads to an actor`, node.loc);
      if (node.kind === 'adt') {
        // Only what every variant has can be read without looking which one it is.
        const [first, ...rest] = node.variants;
        const shared = (first?.fields ?? []).filter((f) => rest.every((v) => v.fields.some((g) => g.name === f.name && same(g.ann, f.ann))));
        this.types.set(node.name, { ...node, params: node.typeParams, fields: shared });
        for (const v of node.variants) if (!v.of) this.ctors.set(v.name, { type: node.name, params: node.typeParams, fields: v.fields });
      } else {
        const fields = node.whole;
        this.types.set(node.name, { ...node, params: node.typeParams, fields });
        this.ctors.set(node.name, { type: node.name, params: node.typeParams, fields });
        for (const t of node.traits ?? []) this.traitsOf(node.name).add(t);
        this.addMethods(node.name, node.methods ?? []);
      }
    }
  }

  traitsOf(type) { if (!this.implemented.has(type)) this.implemented.set(type, new Set()); return this.implemented.get(type); }

  /** Every type that is written down has to exist. */
  typeNames(value, vars, near = null) {
    if (Array.isArray(value)) { value.forEach((v) => this.typeNames(v, vars, near)); return; }
    if (!value || typeof value !== 'object' || value.k) return;
    const loc = value.loc ?? near;
    let inner = value.typeParams?.length ? new Map([...vars, ...value.typeParams.map((p) => [p.name, p])]) : vars;
    if (this.shares && value.type === 'TraitDecl') inner = new Map([...inner, ['Self', value]]);
    for (const p of value.typeParams ?? []) for (const b of p.bounds) if (!ABILITIES[b] && !this.traits.has(b) && !this.types.has(b)) this.report(`\`${b}\` is nothing a type can do. There is ${[...Object.keys(ABILITIES), ...this.traits.keys()].join(', ')}`, value.loc);
    for (const [key, v] of Object.entries(value)) {
      if (key === 'loc') continue;
      if (holdsType(value, key) && v?.name) this.typeName(v, inner, loc);
      else this.typeNames(v, inner, loc);
    }
  }

  typeName(t, vars, loc) {
    if (!t || vars.has(t.name)) return;
    if (this.shares && this.traits.has(t.name)) { this.report(`\`${t.name}\` is a trait, and not a type of a value.${this.cfg.generics !== 'none' && this.cfg.bounds === 'named' ? ` Take any type that has it: ${this.cfg.blocks === 'sexpr' ? `(T ${t.name})` : `T: ${t.name}`}` : ''}`, loc ?? t.loc); return; }
    if (t.name === 'Address' && !this.addresses && !this.types.has('Address')) { this.report('there is no type called `Address`', loc); return; }
    const own = this.types.get(t.name);
    const takes = own ? own.params?.length ?? 0 : Object.hasOwn(this.builtIn, t.name) ? this.builtIn[t.name] : undefined;
    if (takes === undefined && !this.actors.has(t.name) && !this.traits.has(t.name)) { this.report(`there is no type called \`${t.name}\``, loc ?? t.loc); return; }
    if (t.args?.length && Number.isInteger(takes) && takes !== t.args.length) this.report(`\`${t.name}\` takes ${takes || 'no'} type${takes === 1 ? '' : 's'}, not ${t.args.length}`, loc);
    (t.args ?? []).forEach((a) => this.typeName(a, vars, loc));
    const stays = t.name === 'Topic' && own?.inLibrary && this.staysHere(t.args?.[0]);
    if (stays) this.report(`${this.say(stays)} cannot be in a topic, as it only means something where it is`, loc);
  }

  /** Names given with `spawn ... as` are visible everywhere, so they are gathered up front. */
  findNames(value) {
    if (!['name', 'registry'].includes(this.cfg.actorAddress) || !value || typeof value !== 'object') return;
    const starts = value.type === 'Spawn' || value.type === 'Child';
    // Where nobody writes types, the first actor in a registry says what it holds.
    if (starts && value.address && this.addresses) { const name = this.registryIn(value.address); if (this.registries.has(name) && !this.registries.get(name) && this.actors.has(value.value.callee?.name)) this.registries.set(name, T(value.value.callee.name)); }
    if (starts && value.as) this.registered.set(value.as, T('Ref', T(value.value.callee?.name ?? 'Actor')));
    Object.values(value).forEach((v) => this.findNames(v));
  }

  addMethods(type, methods) {
    if (!this.methods.has(type)) this.methods.set(type, new Map());
    for (const m of methods) this.methods.get(type).set(m.name, m);
  }

  findMethod(typeName, name) {
    for (let t = typeName; t; t = this.types.get(t)?.parent) {
      const m = this.methods.get(t)?.get(name);
      if (m) return m;
    }
    return null;
  }

  // ---- compatibility
  compatible(want, got, inside = false) {
    want = this.leads(want); got = this.leads(got);
    if (!want || !got || want.name === 'Any' || got.name === 'Any') return true;
    if (got.name === 'Null') return this.cfg.nullSafety === 'classic_null' || Boolean(want.nullable);
    if (got.name === 'Int' && want.name !== 'Int' && this.numbers.has(want.name)) return got.lit || (!inside && this.cfg.numberMix === 'auto' && (want.name === 'Float' || want.name === 'Decimal'));
    if (want.name === 'String' && got.name === 'Address' && !this.calls) return !inside || this.cfg.mutability === 'pure_immutable';
    const leading = (want.name === 'Pid' && got.name === 'Ref') || (want.name === 'Ref' && got.name === 'Address') || (this.calls && want.name === 'Address' && (got.name === 'Ref' || (got.name === 'Pid' && !want.args?.length))) || this.looksAt(want, got);
    if (want.name !== got.name && !leading) {
      for (let t = got.name; t; t = this.types.get(t)?.parent) if (t === want.name || this.hasShape(want.name, t)) return true;
      if (this.traits.has(want.name)) return this.hasAbility(got, want.name);
      return this.cfg.compatibility === 'structural' && this.sameShape(want.name, got.name);
    }
    if (!want.args?.length || !got.args?.length) return true;
    if (LEADS.has(want.name)) return !want.args[0] || !got.args[0] || (want.args[0].name === got.args[0].name || (this.promises.has(want.args[0].name) && !(inside && this.cfg.mutability !== 'pure_immutable') && !this.lacks(got.args[0].name, want.args[0].name)));
    // Others look at the same table, so whoever writes to it has to know exactly what is in there.
    if (['Table', 'Caller'].includes(want.name) && this.builtIn[want.name] && !this.types.has(want.name) && !got.args.every((a, i) => this.compatible(a, want.args[i], true))) return false;
    if (want.name === 'Function' && this.promises.size && want.args.length === got.args.length) return want.args.every((a, i, all) => (i < all.length - 1 ? this.compatible(got.args[i], a) : this.compatible(a, got.args[i])));
    return want.args.length === got.args.length && want.args.every((a, i) => this.compatible(a, got.args[i], true));
  }

  /** Why an actor does not keep a protocol, or null if it does. It may accept more than that. */
  lacks(actor, protocol) {
    if (actor === protocol) return null;
    if (this.supervisors.has(actor)) return `${actor} is a supervisor and takes no messages`;
    if (this.fitting.some(([a, p]) => a === actor && p === protocol)) return null;
    this.fitting.push([actor, protocol]);
    try {
      for (const m of this.protocols.get(protocol) ?? []) {
        let own = (this.protocols.get(actor) ?? []).filter((x) => x.name === m.name).reduce((best, x) => (best && best.params.length === m.params.length ? best : x), null);
        if (!own) return `${actor} does not accept ${m.name}`;
        if (own.kind !== m.kind) return `${m.name} is a ${own.kind} in ${actor}, not a ${m.kind}`;
        const [asks, takes] = [own.typeParams ?? [], m.typeParams ?? []];
        if (asks.length !== takes.length) return `${m.name} leaves ${asks.length || 'no'} type${asks.length === 1 ? '' : 's'} open in ${actor}, not ${takes.length || 'none'}`;
        // Both call their types what they like.
        const vars = new Map(asks.map((p, i) => [p.name, T(takes[i].name)]));
        const more = asks.flatMap((p, i) => p.bounds.filter((b) => !takes[i].bounds.includes(b)));
        if (more.length) return `${m.name} asks for ${more.join(' and ')} in ${actor}, which ${protocol} does not promise`;
        own = { ...own, params: own.params.map((p) => ({ ...p, ann: fill(p.ann, vars) })), ret: fill(own.ret, vars) };
        const list = (x) => (x.params.length ? `(${x.params.map((p) => this.say(p.ann ?? null)).join(', ')})` : 'nothing');
        if (own.params.length !== m.params.length || !own.params.every((p, i) => this.carries(p.ann, m.params[i].ann))) return `${m.name} carries ${list(own)} in ${actor}, not ${list(m)}`;
        if (Boolean(own.ret) !== Boolean(m.ret) ? this.writesReturns : !this.carries(m.ret, own.ret)) return `${actor} answers ${m.name} with ${this.say(own.ret ?? T('Unit'))}, not ${this.say(m.ret ?? T('Unit'))}`;
      }
      return null;
    } finally { this.fitting.pop(); }
  }

  /** Messages are not converted on their way, so an Int does not go where a Float is expected. */
  carries(want, got) { return !want || !got || ((want.name === got.name || !this.isNumber(want)) && this.compatible(want, got)); }

  /** Whether another type is one of the shapes of this one. */
  hasShape(type, name) { return Boolean(this.types.get(type)?.variants?.some((v) => v.of && v.name === name)); }

  /** Whether a type can do what a bound asks for. */
  hasAbility(type, ability) {
    const own = this.generics.get(type.name);
    if (own) return own.bounds.includes(ability);
    if (this.shares && this.traits.has(ability)) return !this.lacksImpl(type, ability);
    if (ability === 'Ord' && this.ordered(type)) return true;
    if (ABILITIES[ability]) return ABILITIES[ability].types.includes(type.name) || this.isNumber(type);
    if (this.types.has(ability)) return this.compatible(T(ability), type);
    if (this.traitsOf(type.name).has(ability)) return true;
    return this.cfg.compatibility === 'structural' && (this.traits.get(ability) ?? []).every((m) => this.findMethod(type.name, m.name));
  }

  /** Why a type does not have a trait, or null if it does. A list may only have one if what it holds has it. */
  lacksImpl(type, trait) {
    if (this.generics.has(type.name)) return this.hasAbility(type, trait) ? null : this.askFor(type.name, trait, trait);
    const have = this.impls.get(trait);
    const impl = type.nullable ? null : have?.get(type.name) ?? [...have?.values() ?? []].find((n) => this.hasShape(n.target, type.name));
    if (!impl) return `there is no \`impl ${trait} for ${this.say(type)}\``;
    for (const [i, p] of (impl.typeParams ?? []).entries()) {
      const held = type.args?.[i];
      for (const b of held ? p.bounds : []) if (!this.hasAbility(held, b)) return this.traits.has(b) ? this.lacksImpl(held, b) : `${this.say(held)} is no ${b}, which \`impl ${trait} for ${impl.target}\` asks for`;
    }
    return null;
  }

  /** Whether values of a type have an order, apart from numbers and texts. */
  ordered(type, through = []) {
    if (type.name === 'Char') return true;
    if (this.cfg.ordering === 'none' || through.includes(type.name)) return through.includes(type.name);
    const can = (t) => !t || (type.params ?? []).includes(t.name) || ABILITIES.Ord.types.includes(t.name) || this.isNumber(t) || this.ordered(t, [...through, type.name]);
    if (type.name === 'Tuple' || (type.name === 'List' && this.cfg.ordering === 'fields')) return (type.args ?? []).every(can);
    const own = this.cfg.ordering === 'fields' && this.types.get(type.name);
    if (!own || own.variants?.some((v) => v.of)) return false;
    const vars = new Map((own.params ?? []).map((p, i) => [p.name, type.args?.[i] ?? null]));
    return (own.variants?.flatMap((v) => v.fields) ?? own.fields).every((f) => can(fill(f.ann, vars)));
  }

  /** Whether this wants a View and gets the Table itself. */
  looksAt(want, got) { return this.builtIn.View && want.name === 'View' && got.name === 'Table' && !this.types.has('View') && !this.types.has('Table'); }

  /** Finds out what the type variables in `want` stand for. The first use decides. */
  learn(want, got, vars) {
    if (!want || !got) return;
    if (vars.has(want.name)) { if (!vars.get(want.name) && got.name !== 'Null') vars.set(want.name, { ...settled(got), borrow: false, nullable: want.nullable ? false : got.nullable }); return; }
    if ((want.name === got.name || this.looksAt(want, got)) && want.args?.length === got.args?.length) want.args?.forEach((a, i) => this.learn(a, got.args[i], vars));
  }

  /** Infers an expression that has to fit `want`, which says what a lambda gets and what a list holds. */
  inferAs(node, want, scope) {
    this.expecting(node, want);
    if (isLiteral(node) && want && want.name !== 'Int' && this.numbers.has(want.name)) {
      // Such a number can be larger than an Int, so it is taken as it stands.
      if (typeof node.value === 'bigint') node.isWide = true; else this.infer(node, scope);
      this.inRange(node, want);
      return bare(want);
    }
    if (node.type === 'Lambda') {
      const args = want?.name === 'Function' && want.args.length ? want.args : [];
      const inner = new Scope(scope);
      if (node.splits && args.length === 2) return this.takesTuple(node, args, inner);
      if (args.length && args.length - 1 !== node.params.length) this.report(`this function takes ${node.params.length} argument${node.params.length === 1 ? '' : 's'}, but it is called with ${args.length - 1}`, node.loc);
      node.params.forEach((p, i) => this.introduce(p, args.length > i + 1 ? args[i] : null, inner, node.loc));
      const result = this.given(node, args.at(-1), inner);
      return T('Function', ...node.params.map((_, i) => (args.length > i + 1 ? args[i] : null)), result);
    }
    if (node.type === 'List' && want?.name === 'List' && want.args?.[0]) {
      const types = node.items.map((x) => this.inferAs(x, want.args[0], scope));
      const items = types.every((t) => t && this.compatible(want.args[0], t)) ? want : T('List', this.together(types, 'a list', node.loc));
      if (!node.rest) return items;
      const rest = this.rest(node.rest, this.inferAs(node.rest, want, scope));
      return items === want && rest && this.compatible(want, rest) ? want : this.unify([items, rest]);
    }
    // Which function a shared name means depends on how many arguments it will get.
    if (node.type === 'Ident' && want?.name === 'Function' && want.args.length && this.counted.get(node.name)?.length > 1 && !scope.find(node.name)) {
      const fn = this.functionFor(node.name, want.args.length - 1);
      return fn ? this.functionType(fn) : this.report(`no clause of \`${node.name}\` takes ${want.args.length - 1} argument${want.args.length === 2 ? '' : 's'}`, node.loc);
    }
    return this.infer(node, scope);
  }

  /** One tuple comes, and each of its parts gets a name. If nothing else says what comes, this does. */
  takesTuple(node, [whole, result], scope) {
    const count = node.params.length;
    const type = whole ?? T('Tuple', ...node.params.map(() => null));
    const fits = type.name === 'Tuple' && type.args.length === count;
    if (type.name === 'Tuple' && !fits) this.report(`this function has ${count} names for the ${type.args.length} values of ${this.say(type)}. Write \`_\` for what it does not need`, node.loc);
    else if (!fits) this.report(`this function takes ${count} arguments, but it is called with one, which is ${this.say(type)}`, node.loc);
    // What comes has to have a name, and a part of a tuple does not.
    node.isSplit = true;
    node.params.forEach((p, i) => this.introduce(p, fits ? type.args[i] : null, scope, node.loc));
    return T('Function', type, this.given(node, result, scope));
  }

  /** Tells every `json.read` that this value comes from what it has to give. */
  expecting(node, want) {
    if (!this.reads || !node || !want) return;
    const last = (body) => this.expecting(Array.isArray(body) ? body.at(-1) : body, want);
    switch (node.type) {
      case 'If': last(node.then); last(node.else); return;
      case 'Match': case 'Versions': node.arms.forEach((a) => last(a.body)); return;
      case 'Block': last(node.body); return;
      case 'Return': case 'Finish': this.expecting(node.value, want); return;
      case 'Propagate': this.expecting(node.value, T('Result', want, null)); return;
      case 'Lambda': if (want.name === 'Function') this.expecting({ type: 'Block', body: node.body }, want.args.at(-1)); return;
      case 'Tuple': if (want.name === 'Tuple') node.items.forEach((item, i) => this.expecting(item, want.args[i])); return;
      case 'Pipe': { const failing = failingStep(node); if (failing) this.expecting(failing, want); else this.expecting({ type: 'Call', callee: node.right.type === 'Call' ? node.right.callee : node.right, args: [node.left, ...(node.right.args ?? [])] }, want); return; }
      case 'Call': if ({ Ok: 'Result', Some: 'Option' }[node.callee.name] === want.name && want.name) return this.expecting(node.args?.[0]?.value ?? node.args?.[0], want.args?.[0]);
        if ((this.isReader(node.callee) || READERS.has(node.callee.name)) && want.name === 'Result' && want.args?.[0]) this.toRead.set(node.callee, want.args[0]); else this.passesOn(node, want); return;
      default:
    }
  }

  /** What a call has to give says what its arguments are, as in `results.unwrap(json.read(text))`. */
  passesOn({ callee, args }, want) {
    if (callee.type !== 'Ident' || !args) return;
    const fn = this.functionFor(callee.name, args.length), known = fn ? null : builtin(canonicalName(callee.name), this.cfg)?.t;
    const [takes, gives] = fn ? [inputs(fn).map((p) => p.ann), fn.ret] : known ?? [];
    if (!gives || !(fn ? fn.typeParams?.length : ['Option', 'Result'].includes(takes[0]?.name) || args.some((a) => a?.type === 'Lambda'))) return;
    const vars = new Map((fn ? fn.typeParams.map((p) => p.name) : [...variablesIn(T('Tuple', ...takes, gives))]).map((n) => [n, null]));
    this.learn(gives, want, vars);
    // One that reads what its own caller wants has to know that when it runs.
    if (fn && [...vars.values()].some(Boolean)) callee.binds = vars;
    args.forEach((a, i) => takes[i] && this.expecting(a, fill(takes[i], vars)));
  }

  isReader(callee) { return this.reads && callee.type === 'Ident' && callee.name.includes('.') && builtin(canonicalName(callee.name), this.cfg)?.key === 'jsonread'; }

  /** The same for a function of the library, whose type parameters nothing else settles. */
  readingLibrary(callee, fn, args, scope, loc) {
    const result = this.signature(fn, args, scope, loc);
    const type = this.toRead.get(callee);
    if (!type || type.args?.some((a) => !a)) return this.report(`nothing says what is read here. Give the result of \`${callee.name}\` a type`, loc);
    for (const t of READERS.get(callee.name)(type)) {
      const why = !this.isOpen(t) && unreadable(t, this.types, this.numbers);
      if (why) return this.report(`${why === this.say(t) ? why : `${why}, which is in ${this.say(t)},`.replace(',,', ',')} cannot be read from data`, loc);
    }
    callee.reads = type;
    return T('Result', type, result?.args?.[1] ?? null);
  }

  /** Whether this is only known by whoever calls the function around it. */
  isOpen(type) { return hasServices(this.cfg) && [...variables(type)].some((n) => this.generics.has(n)); }

  /** The name of a type where a function takes a `Type`. */
  typeValue(node, want, scope) {
    if (want?.name !== 'Type' || node.type !== 'Ident' || scope.find(node.name) || !this.types.has(node.name)) return null;
    node.isType = true;
    return T('Type', T(node.name, ...(this.types.get(node.name).params ?? []).map(() => null)));
  }

  /** `reflection.note(field, Column)` gives what the annotation holds. */
  noteOn(args, scope, loc) {
    const [of, note] = args;
    if (this.typeValue(of, T('Type'), scope) === null) this.infer(of, scope);
    const decl = note.type === 'Ident' && !scope.find(note.name) ? this.annotations.get(note.name) : null;
    if (!decl) return this.report('`reflection.note` needs the name of an annotation', note.loc ?? loc);
    const types = decl.params.map((p) => p.ann);
    return T('Option', types.length === 1 ? types[0] : types.length ? T('Tuple', ...types) : UNIT);
  }

  /** A file becomes a part of the program, so its path is known and leads to one before that runs. */
  asset(fn, args, scope, loc) {
    const before = this.errors.length, name = fn.name.slice('assets.'.length);
    const type = this.signature(fn, args, scope, loc);
    if (this.errors.length === before) {
      const why = args[0].type === 'Str' ? assetProblem(name, args[0].value) : notWrittenOut(name);
      if (why) this.report(why, loc);
    }
    return type;
  }

  /** `json.read(text)`: the type goes along to where the program runs. */
  reading(callee, args, scope, loc) {
    this.args(callee.name, [{ name: 'text', ann: STRING }], args, scope, loc);
    const type = this.toRead.get(callee);
    if (!type) return this.report(`nothing says what to read here. Give the result a type, as in \`${this.cfg.varKeyword === 'none' ? '' : `${this.cfg.varKeyword} `}${this.cfg.typeSyntax === 'prefix' ? `${this.say(T('Result', T('User'), STRING))} user` : `user: ${this.say(T('Result', T('User'), STRING))}`} ${this.cfg.assignOp} ${callee.name}(text)\``, loc);
    const why = this.isOpen(type) ? null : this.generics.size && [...variables(type)].find((n) => this.generics.has(n)) || unreadable(type, this.types, this.numbers);
    if (why) return this.report(`${why === this.say(type) ? why : `${why} which is in ${this.say(type)},`.replace(',,', ',')} cannot be read from data`, loc);
    for (const decl of this.typesIn(type)) for (const f of shapesIn(decl, this.types).flatMap((s) => s.fields)) {
      if (this.cfg.missingField === 'option' && f.default && !isWrittenOut(f.default)) this.report(`\`${f.name}\` in \`${decl.name}\` has a default value that is worked out each time, and reading can only use one that is written out. An Option is None where it is missing`, loc);
    }
    callee.reads = type;
    return T('Result', type, STRING);
  }

  /** Every declared type that values of a type can hold. */
  typesIn(type, found = new Set()) {
    for (const a of type?.args ?? []) this.typesIn(a, found);
    const decl = this.types.get(type?.name);
    if (!decl || found.has(decl)) return found;
    found.add(decl);
    for (const f of shapesIn(decl, this.types).flatMap((s) => s.fields)) this.typesIn(f.ann, found);
    return found;
  }

  /** Everything that is noted about a type, its shapes and their fields. */
  notesOn(node, scope) {
    const shapes = shapesIn(node, this.types);
    for (const x of [node, ...(node.variants ?? []), ...(node.fields ?? node.variants.flatMap((v) => (v.of ? [] : v.fields)))]) {
      for (const [i, n] of (x.notes ?? []).entries()) {
        const of = this.annotations.get(n.of);
        if (x.notes.findIndex((o) => o.of === n.of) < i) this.report(`\`@${n.of}\` stands here twice`, n.loc);
        this.args(`@${n.of}`, of.params, n.args, scope, n.loc);
      }
    }
    if (!this.reads) return;
    const apart = (list, key) => list.forEach((x, i) => {
      const other = list.slice(0, i).find((o) => o.name !== x.name && key(o) === key(x));
      if (other) this.report(`\`${other.name}\` and \`${x.name}\` have the same name in JSON: \`${key(x)}\``, node.loc);
    });
    if (node.variants) apart(shapes, shapeKey);
    for (const s of shapes) {
      apart(s.fields, (f) => fieldKey(f, this.cfg));
      const tag = this.cfg.shapeTag === 'type' && !isSingle(node) && s.fields.find((f) => f.notes && fieldKey(f, this.cfg) === 'type');
      if (tag) this.report(`\`${tag.name}\` cannot be called \`type\` in JSON: that is where the name of the variant goes`, node.loc);
    }
  }

  /** What a function without a name gives back. `return` and `?` leave this function, and not the one around it. */
  given(node, want, scope) {
    const isBlock = node.body.type === 'Block';
    const saved = this.lambda;
    this.block(node.parts ?? [], scope);
    const own = this.lambda = { want, returned: [], failed: [] };
    if (isBlock && this.cfg.returnStyle === 'implicit') this.expecting(node.body, want);
    const last = isBlock ? this.block(node.body.body, scope) : this.inferAs(node.body, want, scope);
    this.lambda = saved;
    if (isBlock) this.lambdas.add(node);
    // Where nothing is wanted, nobody looks at what comes last.
    if (saysVoid(this.cfg) && want?.name === 'Unit' && !own.returned.some((t) => t && t.name !== 'Unit')) {
      for (const { t, loc } of own.failed) this.leaves(t, UNIT, 'this function', loc);
      return UNIT;
    }
    const falls = !isBlock || (this.cfg.returnStyle === 'implicit' && !this.endsEarly(node.body.body));
    const types = [...(falls ? [last] : []), ...own.returned];
    const type = types.length ? this.unify(types) : isBlock && !this.endsEarly(node.body.body) ? UNIT : null;
    const names = [...new Set(types.map((t) => t && this.say(bare(t))))];
    if (!type && names.length > 1 && types.every((t) => t && t.name !== 'Any' && !this.generics.has(t.name))) return this.report(`a function has one return type, and this one returns ${names.join(' and ')}`, node.loc);
    for (const { t, loc } of own.failed) this.leaves(t, type, 'this function', loc);
    return type;
  }

  /** What follows `|` or `..` in a list has to be a list too. */
  rest(node, type) { return type && type.name !== 'List' ? this.report(`the rest of a list has to be a list, not ${this.say(type)}`, node.loc) : type; }

  /** The function a call means, by the number of its arguments and the names it gives them. */
  functionFor(name, count, names = []) {
    const all = this.counted.get(name) ?? [];
    if (all.length < 2) return this.functions.get(name);
    return all.find((fn) => { const [least, most] = counts(fn); return count >= least && count <= most && names.every((n) => fn.params.some((p) => p.name === n)); });
  }

  functionType(fn) {
    const vars = new Map((fn.typeParams ?? []).map((p) => [p.name, null]));
    return T('Function', ...inputs(fn).map((p) => fill(p.ann, vars)), fill(this.returned(fn), vars));
  }

  wrongCount(name, count, loc) {
    const all = this.counted.get(name).map((fn) => counts(fn)[1]).sort((a, b) => a - b);
    return this.report(`\`${name}\` takes ${all.join(', ').replace(/, (\d+)$/, ' or $1')} arguments, got ${count}`, loc);
  }

  introduce(name, type, scope, loc, mutable = false) {
    const known = this.same?.get(name);
    if (known) {
      if (!known.type) known.type = settled(type);
      else if (type && !(this.compatible(known.type, type) && this.compatible(settled(type), known.type))) this.report(`\`${name}\` is ${this.say(known.type)} on one side of \`or\`, and ${this.say(type)} on another`, loc);
      return known;
    }
    if (this.reuse !== 'shadow' && name !== '_' && !name.startsWith(LOOP_ITEM) && scope.findLocal(name) && !(this.reuse === 'block' && scope.vars.has(name))) this.report(rebindMessage(name, this.cfg), loc);
    scope.add(name, type, mutable);
  }

  sameShape(want, got) {
    const a = this.types.get(want), b = this.types.get(got);
    if (!a || !b || a.kind === 'adt' || b.kind === 'adt') return false;
    return a.fields.every((f) => b.fields.some((g) => g.name === f.name && this.compatible(f.ann, g.ann)));
  }

  expect(want, got, loc, what) {
    if (this.compatible(want, got)) return;
    if (got.name === 'Null') this.report(`${what} is ${this.say(want)} and can never be null`, loc);
    else this.report(`${what} expects ${this.say(want)}, got ${this.say(got)}${want.name === 'Address' && got.name === 'String' ? `. ${this.visibly()}` : ''}${this.whyNot(want, got)}${/^(html\.)?Html$/.test(want.name) && got.name === 'String' && writesHtml(this.cfg) ? '. Write a page as `html"..."`' : ''}`, loc);
  }

  /** What is missing where an address does not keep a protocol. */
  whyNot(want, got) {
    const [to, from] = [want, got].map((t) => (t = this.leads(t), LEADS.has(t?.name) ? t.args?.[0]?.name : null));
    const why = from && this.promises.has(to) && this.lacks(from, to);
    return why ? `. ${why}` : '';
  }

  unify(types) {
    const known = types.filter(Boolean);
    if (known.length !== types.length || !known.length) return null;
    if (known.some((t) => t.name === 'Null') && known.some((t) => t.name !== 'Null')) {
      const rest = this.unify(known.filter((t) => t.name !== 'Null'));
      return rest && { ...rest, nullable: this.cfg.nullSafety === 'nullable' };
    }
    if (known.every((t) => same(bare(t), bare(known[0])))) return known.find((t) => t.nullable) ?? known.find((t) => !t.lit) ?? known[0];
    if (known.every((t) => this.isNumber(t))) {
      const names = new Set(known.filter((t) => !t.lit).map((t) => t.name));
      if (this.cfg.numberMix === 'auto' && (names.has('Float') || names.has('Decimal'))) names.delete('Int');
      return names.size === 1 ? T([...names][0]) : null;
    }
    if (!this.calls && known.every((t) => t.name === 'String' || t.name === 'Address') && known.some((t) => t.name === 'String')) return STRING;
    if (!known.every((t) => t.name === known[0].name)) return this.shared(known);
    // Some(1) and None, or Ok(1) and Err("x"), each know a part.
    const args = known[0].args?.map((_, i) => { const parts = known.map((t) => t.args?.[i]).filter(Boolean); return parts.length ? this.unify(parts) : null; });
    return { ...known[0], args: args ?? [] };
  }

  /** A number in the source has to fit in the type it gets. */
  inRange(node, type) {
    if (!isLiteral(node) || !/^[IU]\d+$/.test(type?.name ?? '')) return;
    const [low, high] = sizeLimits(type.name);
    const v = literalValue(node);
    if (v < low || v > high) this.report(`${v} does not fit in ${/^[IU]8$/.test(type.name) ? 'a' : 'an'} ${type.name}, which goes from ${low} to ${high}`, node.loc);
  }

  /** The type of values that are kept in one place, which has to be the same for all of them. */
  together(types, what, loc) {
    const type = this.unify(types);
    if (type || !types.length || !types.every(Boolean)) return type;
    const names = [...new Set(types.map((t) => this.say(bare(t))))];
    if (this.cfg.compatibility === 'structural' && types.every((t) => this.types.has(t.name))) return null;
    if (names.length < 2 || types.some((t) => t.name === 'Any' || t.name === 'Function' || LEADS.has(t.name) || this.actors.has(t.name) || this.generics.has(t.name))) return null;
    return this.report(`${what} holds values of one type, and this one has ${names.join(' and ')}`, loc);
  }

  /** What two declared types have in common: a class both extend, or a trait both have. */
  shared(types) {
    const above = (name) => { const out = []; for (let t = name; t; t = this.types.get(t)?.parent) out.push(t, ...this.traitsOf(t)); return out; };
    if (!types.every((t) => this.types.has(t.name))) return null;
    const common = above(types[0].name).find((name) => types.every((t) => above(t.name).includes(name)));
    const lists = common ? [] : [...this.types.keys()].filter((name) => types.every((t) => t.name === name || this.hasShape(name, t.name)));
    return common ? T(common) : lists.length === 1 ? T(lists[0]) : null;
  }

  /** A value that comes from different branches has one type. */
  oneType(node) {
    const names = this.clashes.get(node);
    if (names) this.report(`this value is ${names.join(' or ')}, depending on the branch. It needs one type`, node.loc);
  }

  // ---- statements
  block(body, scope) {
    let last = UNIT;
    for (const node of body) last = this.infer(node, scope);
    return last;
  }

  scoped(body, scope) { return this.block(body, new Scope(scope)); }

  function(node, scope, selfType = null) {
    if (!node.body) return;
    const saved = this.fn, around = this.lambda;
    this.lambda = null;
    const outside = this.generics;
    const own = [...(selfType ? this.types.get(selfType)?.params ?? [] : []), ...(node.typeParams ?? [])];
    // Late bounds: the body is looked at again for every type it is used with.
    if (own.length) this.generics = new Map([...outside, ...own.map((p) => [p.name, p])]);
    this.fn = { node, returns: false };
    for (const p of inputs(node)) if (p.default) this.expect(p.ann, this.inferAs(p.default, p.ann, scope), p.default.loc ?? node.loc, `\`${p.name}\``);
    const start = () => {
      const inner = new Scope(scope, true);
      if (!selfType) return inner;
      const self = T(selfType, ...(this.types.get(selfType)?.params ?? []).map((p) => T(p.name)));
      inner.add('self', self);
      inner.add('this', self);
      return inner;
    };
    const finish = (body, inner) => {
      if (node.ret && this.cfg.returnStyle === 'implicit') this.expecting(body.at(-1), this.open(node.ret));
      const result = this.block(body, inner);
      if (node.ret && this.cfg.returnStyle === 'implicit' && !this.endsEarly(body)) node.ret.name !== 'Unit' && !this.lacksElse(body.at(-1)) && this.expect(this.open(node.ret), result, body.at(-1)?.loc ?? node.loc, `\`${node.name}\``);
    };
    this.needsTypes(node);
    const types = inputs(node).map((p) => this.open(p.ann));
    if (versionsOf(node)) this.versions(node, types, start, finish);
    else {
      const inner = start();
      inputs(node).forEach((p, i) => inner.add(p.name, types[i], this.cfg.mutability === 'mutable_default'));
      finish(node.body, inner);
    }
    if (node.ret && node.ret.name !== 'Unit' && this.cfg.returnStyle === 'explicit' && !this.fn.returns) this.report(`\`${node.name}\` promises ${this.say(node.ret)} but never returns`, node.loc);
    this.fn = saved;
    this.lambda = around;
    this.generics = outside;
  }

  /** Where signatures are written with types, every parameter has one. */
  needsTypes(node) {
    if (!this.writesTypes) return;
    const bare = inputs(node).filter((p) => !p.ann);
    if (!bare.length) return;
    if (versionsOf(node)) this.report(`\`${node.name}\` needs its types in a line above its clauses`, node.loc);
    else bare.forEach((p) => this.report(`\`${p.name}\` in \`${node.name}\` needs a type`, node.loc));
  }

  /** The versions of a function or handler: each has its own names, and together they cover every argument. */
  versions(node, types, start, finish) {
    const arms = versionsOf(node);
    this.branches(arms.map((arm) => () => {
      const inner = start();
      arm.patterns.forEach((p, i) => this.bind(p, types[i], inner));
      this.guard(arm, inner);
      finish(arm.body, inner);
    }));
    const left = this.leftOut(arms, types).map((row) => { const parts = row.map((p) => this.shown(p)); return `\`${this.cfg.blocks === 'sexpr' ? `(${[node.name, ...parts].join(' ')})` : `${node.name}(${parts.join(', ')})`}\``; });
    if (left.length) this.report(`\`${node.name}\` is not exhaustive: ${left.join(', ')} not covered`, node.loc);
  }

  /** A pattern with the names of its fields, where this language writes them. */
  shown(pattern) {
    const byName = constructStyle(this.cfg) !== 'order';
    return printPattern(mapPattern(pattern, (p) => {
      const ctor = p.type === 'PCtor' && byName ? this.ctors.get(p.name) : null;
      if (!ctor?.fields.length || this.types.get(ctor.type)?.distinct) return p;
      const given = ctor.fields.map((f, i) => ({ name: f.name, pattern: p.args[i] })).filter((f) => f.pattern && f.pattern.type !== 'PWild');
      if (!given.length && this.cfg.fieldRest !== 'marked') return p;
      return { type: 'PCtor', name: p.name, fields: given, open: given.length < ctor.fields.length };
    }), this.cfg);
  }

  guard(arm, scope) { if (arm.when) this.condition(arm.when, scope); }

  /** Reports branches that can never run, and gives examples of what no branch covers. */
  leftOut(arms, types, shapes = (type, found) => this.shapes(type, found)) {
    const rows = [];
    for (const arm of arms) {
      const row = arm.patterns ?? [arm.pattern];
      const loc = arm.loc ?? row[0]?.loc;
      let ways;
      try { ways = eachWay(row, loc); } catch (e) { if (!(e instanceof PLError)) throw e; this.report(e.message, loc); return []; }
      // With a condition, a second way is looked at if it fails for the first.
      const before = [...rows], fits = [];
      for (const way of ways) if (reachable(before, way, types, shapes)) { fits.push(way); if (ways.length > 1) before.push(way); }
      if (!fits.length) this.report('this never runs, because what stands above covers it already', loc);
      else if (fits.length < ways.length) this.report('a part of this never fits, because what stands before it covers it already', loc);
      if (!arm.when) rows.push(...ways);
    }
    return uncovered(rows, types, shapes);
  }

  /** The type a value has if it can look like all of this, or nothing if that is no single type. */
  typeWith(names) {
    if (!names.length) return null;
    const type = this.types.get(this.ctors.get(names[0]).type);
    if (names.every((n) => this.ctors.get(n).type === type.name)) return type;
    return [...this.types.values()].filter((t) => names.every((n) => t.variants?.some((v) => v.name === n))).sort((a, b) => a.variants.length - b.variants.length)[0] ?? null;
  }

  /** Everything a value of this type can look like, or null if there is no end to it. */
  shapes(type, found) {
    if (!found.length) return null;
    const t = bare(type);
    const has = (...keys) => found.some((f) => keys.includes(f.key));
    const shape = (key, ...types) => ({ key, types });
    const own = this.types.get(t?.name) ?? (t ? null : this.typeWith(found.map((f) => f.key).filter((key) => this.ctors.has(key))));
    let all = null;
    if (own) {
      const vars = new Map((own.params ?? []).map((p, i) => [p.name, t?.args?.[i] ?? null]));
      const made = (key, fields) => shape(key, ...fields.map((f) => fill(f.ann, vars)));
      if (own.kind === 'adt') all = own.variants.map((v) => made(v.name, v.fields));
      else if (![...this.types.values()].some((other) => other.parent && this.types.get(other.parent) === own)) all = [made(t?.name ?? found[0].key, own.fields)];
    } else if (t?.name === 'Bool' || (!t && has('true', 'false'))) all = [shape('true'), shape('false')];
    else if (t?.name === 'Option' || (!t && has('Some', 'None'))) all = [shape('Some', t?.args?.[0] ?? null), shape('None')];
    else if (t?.name === 'Result' || (!t && has('Ok', 'Err'))) all = [shape('Ok', t?.args?.[0] ?? null), shape('Err', t?.args?.[1] ?? null)];
    else if (t?.name === 'List' || (!t && has('item', 'empty'))) all = [shape('empty'), shape('item', t?.args?.[0] ?? null, t)];
    else if (has('tuple')) all = [shape('tuple', ...(t?.args?.length ? t.args : found.find((f) => f.key === 'tuple').parts.map(() => null)))];
    return all && (type?.nullable || has('null')) ? [...all, shape('null')] : all;
  }

  /** With late bounds a type parameter is unknown while its function is defined. */
  open(t) { return this.cfg.bounds === 'late' && this.generics.size ? fill(t, new Map([...this.generics.keys()].map((n) => [n, this.instance?.get(n) ?? null]))) : t; }

  /** `Num(value: Float)`, as this language writes it. */
  withField(name, field, type) {
    const { blocks, typeSyntax } = this.cfg;
    if (blocks === 'sexpr') return `(${field} : ${type})`;
    return `${name}(${typeSyntax === 'prefix' ? `${type} ${field}` : `${field}: ${type}`})`;
  }

  /**
   * Whether nothing gets past these lines. In a loop, only its own `break` leads to what comes after it.
   */
  neverEnds(body) {
    const either = (...bodies) => bodies.every((b) => this.neverEnds(b ? [b].flat() : []));
    return body.some((n) => {
      switch (n.type) {
        case 'Return': case 'Throw': case 'Stop': case 'Finish': case 'Break': case 'Continue': return true;
        case 'Call': return n.callee.name === 'panic';
        case 'If': return either(n.then, n.else);
        case 'Match': return (this.cfg.matching === 'match' || n.arms.some((a) => a.pattern.type === 'PWild' && !a.when)) && either(...n.arms.map((a) => a.body));
        case 'Receive': return either(...n.arms.map((a) => a.body), ...(n.after ? [n.after.body] : []));
        case 'Try': return either(n.body, n.handler);
        case 'Block': case 'Using': return either(n.body);
        case 'While': return n.cond.type === 'Bool' && n.cond.value && !leavesIn(n.body, n.label).some((x) => x.type === 'Break');
        default: return false;
      }
    });
  }

  /** Looks whether a loop can come to a second round at all. */
  endLoop({ body, label, loc }) {
    if (!this.neverEnds(body)) return;
    const all = leavesIn(body, label);
    if (all.some((n) => n.type === 'Continue')) return;
    const last = all.findLast((n) => n.type !== 'Break');
    const word = last ? { Return: 'return', Stop: 'stop', Throw: errorWords(this.cfg).raise, Finish: last.delegated ? 'delegate' : last.value ? 'reply' : 'next' }[last.type] : all.length ? 'break' : null;
    if (!word) return; // it crashes, which somebody meant
    const spell = (own, plain) => convertName(inModules(this.cfg) ? own : plain, this.cfg.naming);
    this.report(`this loop ends after its first round, because ${word === 'next' ? `\`next\` ends the whole handler. Compute the new state first, for example with \`${spell('lists.reduce', 'reduce')}\`, and write \`next with ${this.cfg.blocks === 'braces' ? '{ ... }' : '(...)'}\` once, after it` : `\`${word}\` stands on every way through it`}`, loc);
  }

  /**
   * An `if` without `else` whose value somebody wants. Gives whether it said so.
   */
  lacksElse(node) {
    const inLast = (body) => Boolean(body?.length) && !this.endsEarly(body) && this.lacksElse(body.at(-1));
    switch (node?.type) {
      case 'If': {
        if (node.else) return [node.then, [node.else].flat()].map(inLast).some(Boolean);
        const last = node.then.at(-1), type = last && this.seen.get(last);
        if (!type || type.name === 'Unit' || this.endsEarly(node.then)) return false;
        if (!this.lacking.has(node)) this.report('this `if` has no value if its condition is false, so it needs an `else`', last.loc ?? node.loc);
        this.lacking.add(node);
        return true;
      }
      case 'Match': return node.arms.map((a) => inLast(a.body)).some(Boolean);
      case 'Block': return inLast(node.body);
      default: return false;
    }
  }

  /** True when control never falls off the end, so the last expression's type is irrelevant. */
  endsEarly(body) {
    const last = body.at(-1);
    return !last || last.type === 'Return' || last.type === 'Throw' || last.type === 'Stop' || last.type === 'Finish' || (last.type === 'Call' && last.callee.name === 'panic');
  }

  let(node, scope) {
    const got = this.inferAs(node.value, this.open(node.ann), scope);
    this.oneType(node.value);
    this.lacksElse(node.value);
    const mutable = this.cfg.mutability === 'mutable_default' || Boolean(node.mutable);
    if (node.pattern) {
      const before = this.errors.length;
      this.bind(node.pattern, got, scope);
      const [other] = got && this.errors.length === before ? this.leftOut([{ pattern: node.pattern }], [got]) : [];
      if (other) this.report(`this may not fit${other[0].type === 'PWild' ? '' : `, because it could be \`${this.shown(other[0])}\``}. A binding has no other branch`, node.pattern.loc);
      for (const n of node.names) if (scope.vars.has(n)) scope.vars.get(n).mutable = mutable;
      return UNIT;
    }
    if (node.names.length > 1) {
      if (got?.name === 'Tuple' && got.args.length !== node.names.length) this.report(`there are ${node.names.length} names for ${got.args.length} values`, node.loc);
      else if (got && got.name !== 'Tuple' && got.name !== 'Any' && node.value.name?.startsWith(LOOP_ITEM)) this.report(`there are ${node.names.length} names for one value of the type ${this.say(got)}`, node.loc);
      node.names.forEach((n, i) => this.introduce(n, got?.name === 'Tuple' ? got.args[i] ?? null : null, scope, node.loc, mutable));
      return UNIT;
    }
    const [name] = node.names;
    if (name === '_') return UNIT;
    const existing = scope.findLocal(name);
    if (existing && ((node.implicit && existing.mutable) || existing.state)) { this.reassign(existing, name, got, node.loc); return UNIT; }
    if (node.ann) this.expect(this.open(node.ann), got, node.value.loc ?? node.loc, `\`${name}\``);
    else if (this.cfg.typing === 'static' && this.cfg.inference === 'explicit' && hasTypes(this.cfg)) this.report(`\`${name}\` needs a type annotation: inference is set to explicit`, node.loc);
    this.introduce(name, this.open(node.ann) ?? (got?.name === 'Null' ? null : got), scope, node.loc, mutable);
    return UNIT;
  }

  reassign(binding, name, got, loc) {
    if (!binding.mutable) this.report(binding.state ? stateMessage(name, this.cfg) : immutableMessage(name, this.cfg), loc);
    else this.expect(binding.type, got, loc, `\`${name}\``);
  }

  condition(node, scope) {
    const t = this.infer(node, scope);
    if (t && t.name !== 'Bool') this.report(`a condition must be Bool, got ${this.say(t)}`, node.loc);
  }

  // ---- expressions
  infer(node, scope) {
    const type = this.typeOf(node, scope);
    this.seen.set(node, type);
    const parts = { Call: node.args, MethodCall: node.args, Construct: node.args, List: node.items, Tuple: node.items, Binary: [node.left, node.right] }[node.type];
    parts?.forEach((x) => this.lacksElse(node.type === 'Construct' ? x.value : x));
    return type;
  }

  typeOf(node, scope) {
    const { loc } = node;
    switch (node.type) {
      case 'Num':
        if (typeof node.value === 'bigint' && this.cfg.intOverflow === 'checked' && BigInt.asIntN(64, node.value) !== node.value) this.report(`${node.value} does not fit in an Int, which has 64 bits`, loc);
        return node.value instanceof Float ? FLOAT : LITERAL;
      case 'Template': { const types = node.parts.map((p) => this.infer(p, scope)); return this.addressOf(node, () => types.at(this.leadsFromLeft ? 0 : -1)) ?? STRING; }
      case 'Html': return this.html(node, scope);
      case 'Map': {
        const types = [0, 1].map((side) => this.together(node.entries.map((e) => this.infer(side ? e.value : e.key, scope)), side ? 'a map' : 'the keys of a map', loc));
        return T('Map', ...types);
      }
      case 'Update': return this.update(node, scope);
      case 'Comptime': return this.infer(node.value, scope);
      case 'Defer': {
        const around = this.putOff;
        this.putOff = true;
        this.infer(node.value, scope);
        this.putOff = around;
        return UNIT;
      }
      case 'Using': {
        const file = this.infer(node.value, scope);
        if (file && file.name !== 'File') this.report(`\`using\` needs something to close, not ${this.say(file)}`, loc);
        const inner = new Scope(scope);
        this.introduce(node.name, file, inner, loc);
        return this.block(node.body, inner);
      }
      case 'Str': return this.addressOf(node) ?? STRING;
      case 'Bool': return BOOL;
      case 'Char': return CHAR;
      case 'Bytes': return BYTES;
      case 'Default': return null; // it is checked where it is declared
      case 'AliasDecl': return UNIT;
      case 'Null': return this.cfg.nullSafety === 'option' ? T('Option') : NULL;
      case 'Ident': return this.ident(node, scope);
      case 'Fn': this.function(node, scope); if (scope.parent) scope.add(node.name, null); return UNIT;
      case 'TypeDecl': {
        for (const { name, fields } of node.fields ? [node] : node.variants) for (const f of fields) {
          if (f.default) this.expect(f.ann, this.inferAs(f.default, f.ann, scope), f.default.loc ?? loc, `\`${f.name}\``);
          if (!f.ann && this.writesTypes && /^\p{Lu}/u.test(f.name)) this.report(`a field needs a name in front of its type: \`${this.withField(name, fields.length === 1 ? 'value' : 'first', f.name)}\``, loc);
          else if (!f.ann && this.writesTypes) this.report(`\`${f.name}\` in \`${node.name}\` needs a type`, loc);
        }
        for (const m of node.methods ?? []) this.function(m, scope, node.name);
        this.notesOn(node, scope);
        return UNIT;
      }
      case 'AnnotationDecl': case 'ExternDecl': return UNIT;
      case 'ImplDecl':
        if (this.shares) { for (const m of node.methods) this.function({ ...m, typeParams: node.typeParams }, scope); return UNIT; }
        if (!this.types.has(node.target)) this.report(`\`${node.target}\` is not a declared type`, loc);
        for (const m of node.methods) this.function(m, scope, node.target);
        return UNIT;
      case 'ActorDecl': this.function({ ...node, params: [], ret: null }, scope); return UNIT;
      case 'ServerDecl': this.serverDecl(node, scope); return UNIT;
      case 'SupervisorDecl': this.supervisorDecl(node, scope); return UNIT;
      case 'TraitDecl': case 'ProtocolDecl': case 'RegistryDecl': case 'Stop': return UNIT;
      case 'Block': return this.scoped(node.body, scope);
      case 'List': {
        const items = T('List', this.together(node.items.map((x) => this.infer(x, scope)), 'a list', loc));
        return node.rest ? this.unify([items, this.rest(node.rest, this.infer(node.rest, scope))]) : items;
      }
      case 'Tuple': return T('Tuple', ...node.items.map((x) => this.infer(x, scope)));
      case 'Packed': {
        node.items.forEach((x, i) => {
          const unit = node.units[i];
          if (isFloatUnit(unit)) { this.expect(FLOAT, this.infer(x, scope), x.loc ?? loc, 'this part'); return; }
          // A number in the source has the type it is stored as, which can be larger than an Int.
          if (isLiteral(x) && unit && unit.name !== 'Bytes') { this.fitsUnit(x, unit); return; }
          const got = this.infer(x, scope);
          if (!unit || unit.name === 'Bytes') this.expect(BYTES, got, x.loc ?? loc, 'this part');
          else if (got && !this.isWhole(got)) this.report(`this part is an integer, stored as ${unit.name}, and not ${this.say(got)}`, x.loc ?? loc);
          this.fitsUnit(x, unit);
        });
        if (node.rest) this.expect(BYTES, this.infer(node.rest, scope), node.rest.loc ?? loc, 'the rest');
        return BYTES;
      }
      case 'Lambda': return this.inferAs(node, null, scope);
      case 'Let': return this.let(node, scope);
      case 'Assign': return this.assign(node, scope);
      case 'Return': {
        if (this.lambda) { this.lambda.returned.push(node.value ? this.inferAs(node.value, this.lambda.want, scope) : UNIT); return null; }
        const got = node.value ? this.inferAs(node.value, this.open(this.fn?.node.ret), scope) : UNIT;
        if (node.value) this.oneType(node.value);
        if (this.fn) {
          this.fn.returns = true;
          if (this.fn.node.ret && !(this.fn.node.type === 'Handler' && repliesAnytime(this.cfg)) && !this.lacksElse(node.value)) this.expect(this.open(this.fn.node.ret), got, loc, `\`${this.fn.node.name}\``);
        }
        return null;
      }
      case 'Throw': this.infer(node.value, scope); if (this.fn && !this.lambda) this.fn.returns = true; return null;
      case 'Break': case 'Continue': return null;
      case 'Guard':
        this.condition(node.cond, scope);
        this.scoped(node.body, scope);
        if (node.word === 'guard' && !['Return', 'Throw', 'Break', 'Continue'].includes(node.body.at(-1)?.type)) this.report('the `else` of a guard has to leave: end it with return, or break inside a loop', loc);
        return UNIT;
      case 'Range':
        for (const end of [node.from, node.to]) { const t = this.infer(end, scope); if (t && t.name !== 'Int') this.report(`a range needs Int, got ${this.say(t)}`, end.loc ?? loc); }
        return T('List', INT);
      case 'Collect': {
        const t = this.infer(node.iter, scope);
        const inner = new Scope(scope);
        this.introduce(node.name, this.itemOf(t, node.iter.loc ?? loc), inner, loc);
        if (node.cond) this.condition(node.cond, inner);
        return T('List', this.infer(node.body, inner));
      }
      case 'If': {
        this.condition(node.cond, scope);
        if (!node.else) { this.branches([() => this.scoped(node.then, scope)]); return UNIT; }
        const ends = (body) => Array.isArray(body) && this.endsEarly(body);
        const types = this.branches([() => this.scoped(node.then, scope), () => (Array.isArray(node.else) ? this.scoped(node.else, scope) : this.infer(node.else, scope))]);
        // A branch that leaves says nothing about the value.
        return this.oneOf(node, types.filter((_, i) => !ends(i ? node.else : node.then)));
      }
      case 'Match': return this.match(node, scope);
      case 'Receive': this.receive(node, scope); if (node.after) { this.duration(node.after.ms, scope); this.scoped(node.after.body, scope); } return null;
      case 'ForIn': {
        const t = this.infer(node.iter, scope);
        const pairs = t?.name === 'Map';
        if (pairs && !node.index) this.report('a map gives two values each time: for key, value in ...', loc);
        const inner = new Scope(scope);
        let item = pairs ? T('Tuple', ...(t.args ?? [])) : this.itemOf(t, node.iter.loc ?? loc);
        const mutable = this.cfg.mutability === 'mutable_default';
        if (node.index) {
          const counts = this.cfg.indexed === 'pair' && !pairs;
          if (!counts && item && item.name !== 'Tuple') this.report(`two loop variables need pairs, like enumerate(...) gives, not ${this.say(item)}`, node.iter.loc);
          this.introduce(node.index, counts ? INT : item?.args?.[0] ?? null, inner, loc, mutable);
          if (!counts) item = item?.args?.[1] ?? null;
        }
        this.introduce(node.name, item, inner, loc, mutable);
        this.repeated(() => this.block(node.body, inner), scope);
        this.endLoop(node);
        return UNIT;
      }
      case 'CFor': {
        const inner = new Scope(scope);
        this.infer(node.init, inner); this.condition(node.cond, inner); this.infer(node.step, inner);
        this.repeated(() => this.scoped(node.body, inner), scope);
        this.endLoop(node);
        return UNIT;
      }
      case 'While': this.condition(node.cond, scope); this.repeated(() => this.scoped(node.body, scope), scope); this.endLoop(node); return UNIT;
      case 'Try': {
        this.scoped(node.body, scope);
        const inner = new Scope(scope);
        inner.add(node.name, null);
        this.block(node.handler, inner);
        return null;
      }
      case 'Binary': return this.binary(node, scope);
      case 'Unary': {
        const t = this.infer(node.value, scope);
        if (node.op === '!') { if (t && t.name !== 'Bool') this.report(`\`!\` needs Bool, got ${this.say(t)}`, loc); return BOOL; }
        if (t && !this.isNumber(t)) this.report(`cannot negate ${this.say(t)}`, loc);
        return t;
      }
      case 'Pipe': {
        const failing = failingStep(node);
        if (failing) return this.infer(failing, scope);
        const { right } = node;
        const call = right.type === 'Call' ? { ...right, args: [node.left, ...right.args] } : { type: 'Call', callee: right, args: [node.left], loc: right.loc ?? loc };
        return this.call(call, scope);
      }
      case 'Call': return this.call(node, scope);
      case 'MethodCall': return this.methodCall(node, scope);
      case 'Construct': return this.construct(node, scope);
      case 'Field': return this.field(node, scope);
      case 'FieldAlone': return this.fieldAlone(node);
      case 'Index': {
        const t = this.infer(node.object, scope);
        const i = this.infer(node.index, scope);
        if (t?.name === 'Tuple') return node.index.type === 'Num' ? t.args[node.index.value] ?? null : null;
        return this.element(t, i, loc);
      }
      case 'Borrow': { const t = this.infer(node.value, scope); return t && { ...t, borrow: true }; }
      case 'Propagate': {
        const t = this.infer(node.value, scope);
        if (t && t.name !== 'Result' && t.name !== 'Option') return this.report(`\`?\` needs a Result or Option, got ${this.say(t)}`, loc);
        if (this.lambda) this.lambda.failed.push({ t, loc });
        else {
          if (this.fn) this.fn.returns = true;
          this.handsOver(t, loc);
        }
        return t?.args?.[0] ?? null;
      }
      case 'Await': {
        const t = this.infer(node.value, scope);
        if (this.fn && !this.fn.node.async) this.report(`\`await\` only works inside async functions, and \`${this.fn.node.name}\` is not async`, loc);
        if (t && t.name !== 'Future') return this.report(`only futures can be awaited, got ${this.say(t)}`, loc);
        return t?.args?.[0] ?? null;
      }
      case 'Spawn': {
        const callee = node.value.type === 'Call' ? node.value.callee : null;
        if (callee?.type !== 'Ident' || !this.actors.has(callee.name)) { this.infer(node.value, scope); return T('Pid'); }
        this.start(node, scope);
        if (node.under) {
          const t = this.address(node.under, scope, '`under` takes');
          const name = t?.args?.[0]?.name;
          if (name && !this.supervisors.has(name)) this.report(`${name} is not a supervisor`, loc);
        }
        return node.address ? (this.addresses ? T('Address', T(callee.name)) : STRING) : T(this.kind, T(callee.name));
      }
      case 'ChanSend': {
        const t = this.infer(node.channel, scope);
        const v = this.infer(node.value, scope);
        if (t && t.name !== 'Channel') this.report(`cannot send into ${this.say(t)}`, loc);
        else if (t?.args?.[0]) this.expect(t.args[0], v, loc, 'this channel');
        this.takes([node.value], scope, loc);
        return UNIT;
      }
      case 'ChanRecv': {
        const t = this.infer(node.channel, scope);
        if (t && t.name !== 'Channel') this.report(`cannot receive from ${this.say(t)}`, loc);
        return t?.args?.[0] ?? null;
      }
      case 'Next': {
        const got = this.infer(node.value, scope);
        const slot = this.server?.state.find((v) => v.name === node.name);
        if (!this.server) this.report('`next` only works inside a message handler', loc);
        else if (!slot) this.report(`\`${node.name}\` is not part of the state of ${this.server.name}`, loc);
        else this.expect(slot.ann, got, loc, `\`${node.name}\``);
        return UNIT;
      }
      case 'Finish': return this.finish(node, scope);
      case 'Reply': {
        const got = this.infer(node.value, scope);
        const handler = this.fn?.node;
        if (handler?.type !== 'Handler') this.report('`reply` only works inside a message handler', loc);
        else if (handler.kind === 'cast') this.report(`${handler.name} is a cast, so nobody waits for a reply`, loc);
        else { this.fn.returns = true; if (handler.ret) this.expect(handler.ret, got, loc, `the reply to ${handler.name}`); }
        return UNIT;
      }
      case 'Monitor': case 'Link': {
        const does = `\`${node.type.toLowerCase()}\``;
        this.address(node.value, scope, `${does} works on`);
        if (this.checked && node.type === 'Monitor' && this.inHelper) this.report(`\`monitor\` brings news to whoever runs it. Use it in an actor${this.cfg.entryPoint === 'main' ? ' or in main' : ''}, where the compiler can see that somebody receives them`, loc);
        if (node.type === 'Monitor' && this.server && !this.server.handlers.some((m) => m.name === 'Down')) this.report(`${this.server.name} monitors an actor but never hears about it: add a handler for ${hasDownHandler(this.cfg) ? '`down(who, reason)`' : '`Down(who, reason)`'}`, loc);
        return UNIT;
      }
      case 'Tell': case 'Ask': {
        const target = this.address(node.target, scope, 'messages go to');
        const handler = this.handlerFor(target, node);
        if (node.delay) this.duration(node.delay, scope);
        if (node.limit) this.duration(node.limit, scope);
        if (node.type === 'Ask' && handler && !this.server?.handlers.includes(handler) && repliesAnytime(this.cfg) && handler.kind === 'on' && !this.replies(handler.body)) this.report(`${handler.name} never replies, so do not wait for it`, loc);
        if (handler?.typeParams?.length) {
          const reply = this.signature({ ...handler, body: null }, node.message.args ?? [], scope, loc);
          this.takes(node.message.args ?? [], scope, loc);
          return node.type === 'Ask' ? this.answer(reply) : node.gives ? target : UNIT;
        }
        if (handler) {
          this.args(handler.name, handler.params, node.message.args ?? [], scope, loc);
          this.takes(node.message.args ?? [], scope, loc);
          return node.type === 'Ask' ? this.answer(handler.ret) : node.gives ? target : UNIT;
        }
        const m = node.message;
        if (m.type === 'Call' && m.callee.type === 'Ident' && /^\p{Lu}/u.test(m.callee.name)) m.args.forEach((a) => this.infer(a, scope));
        else if (!(m.type === 'Ident' && /^\p{Lu}/u.test(m.name))) this.infer(m, scope);
        this.takes(m.args ?? [m], scope, loc);
        return node.type === 'Ask' ? this.answer(null) : node.gives ? target : UNIT;
      }
      default: return null;
    }
  }

  duration(node, scope) {
    const t = this.infer(node, scope);
    if (t && !['Int', 'Float', 'Infinity'].includes(t.name)) this.report(`a time is an integer, in milliseconds, not ${this.say(t)}`, node.loc);
  }

  /** What a call to a server gives, which may be an error if nobody answers. */
  answer(ret) { return applies('askResult', this.cfg) && this.cfg.askResult === 'value' ? this.fallible(ret) : ret; }

  optional(t) { return this.cfg.nullSafety === 'option' ? T('Option', t) : this.cfg.nullSafety === 'nullable' && t ? { ...t, nullable: true } : t; }

  fallible(t) {
    if (this.cfg.errors === 'result') return T('Result', t, STRING);
    return this.cfg.errors === 'multi_return' ? T('Tuple', this.optional(t), this.optional(T('Error'))) : t;
  }

  /** `?` leaves the function with the error, so the function has to be able to return it. */
  handsOver(t, loc) {
    const ret = this.open(this.fn?.node.ret);
    const { type, name } = this.fn?.node ?? {};
    if (type === 'Fn' && canonicalName(name) === 'main' && !ret && this.writesReturns && t?.name === 'Result') return void this.report(`\`?\` leaves \`${name}\` with the error, so \`${name}\` has to return a Result, not nothing`, loc);
    if (type === 'Fn' && name && !ret && this.writesReturns) this.report(`\`?\` leaves \`${name}\` with the error, but \`${name}\` returns nothing`, loc);
    if (!t || !ret || (type === 'Handler' && repliesAnytime(this.cfg))) return;
    this.leaves(t, ret, `\`${name}\``, loc);
  }

  /** `?` ends a function early, so what it leaves with has to fit what that function gives back. */
  leaves(t, ret, name, loc) {
    if (!t || !ret) return;
    const spelled = (key) => convertName(key, this.cfg.naming);
    const hint = t.name === 'Option' && ret.name === 'Result' ? `. \`${spelled('okOr')}\` turns an Option into a Result` : '';
    if (ret.name !== t.name) this.report(`\`?\` leaves ${name} with ${t.name === 'Option' ? 'None' : 'the error'}, so ${name} has to return ${t.name === 'Option' ? 'an Option' : 'a Result'}, not ${this.say(ret)}${hint}`, loc);
    else if (t.name === 'Result' && !this.compatible(ret.args?.[1], t.args?.[1])) this.report(`${name} fails with ${this.say(ret.args[1])}, but this fails with ${this.say(t.args[1])}. Turn one into the other with ${spelled('mapErr')}`, loc);
  }

  /** What a loop gets from a value each time. */
  itemOf(t, loc) {
    t = this.text(t);
    if (t?.name === 'String') return this.cfg.textAccess === 'direct' ? characterType(this.cfg) : this.report(noAccess(this.cfg), loc);
    if (t?.name === 'Bytes') return this.cfg.textAccess === 'direct' ? byteType(this.cfg) : this.report(noBytes(this.cfg), loc);
    if (t && t.name !== 'List' && t.name !== 'Set') return this.report(`cannot loop over ${this.say(t)}`, loc);
    return t?.args?.[0] ?? null;
  }

  /** The value of whichever branch ran. If they differ, that only matters once somebody uses it. */
  oneOf(node, types) {
    const type = this.unify(types);
    if (!type && types.length > 1 && types.every((t) => t && t.name !== 'Unit')) { const names = [...new Set(types.map((t) => this.say(bare(t))))]; if (names.length > 1 && !types.some((t) => t.name === 'Any' || LEADS.has(t.name) || this.actors.has(t.name) || this.generics.has(t.name))) this.clashes.set(node, names); }
    return type;
  }

  /** The type of what is at an index or key. */
  element(t, i, loc, safe = this.cfg.indexing === 'optional') {
    t = this.text(t);
    if (t?.name === 'String' && this.cfg.textAccess !== 'direct') return this.report(noAccess(this.cfg), loc);
    if (t?.name === 'Bytes' && this.cfg.textAccess !== 'direct') return this.report(noBytes(this.cfg), loc);
    const found = t?.name === 'String' ? characterType(this.cfg) : t?.name === 'Bytes' ? byteType(this.cfg) : t?.args?.[t.name === 'Map' ? 1 : 0] ?? null;
    if (t && !['List', 'String', 'Map', 'Bytes'].includes(t.name)) return this.report(`cannot index ${this.say(t)}`, loc);
    if (t?.name === 'Map') this.expect(t.args?.[0], i, loc, 'this map');
    else if (i && t && i.name !== 'Int') this.report(`an index must be Int, got ${this.say(i)}`, loc);
    return safe ? this.optional(found) : found;
  }

  /** `reply value with (count: ...)` and `next with (...)`, which end a handler. */
  finish({ value, changes, loc, delegated }, scope) {
    const handler = this.lambda || this.putOff ? null : this.fn?.node;
    const word = delegated ? 'delegate' : value ? 'reply' : 'next';
    const around = this.putOff;
    if (delegated) this.putOff = true; // nothing in there ends the handler
    const got = value && this.inferAs(value, handler?.ret, scope);
    this.putOff = around;
    if (handler?.type !== 'Handler') this.report(`\`${word}\` only works inside a message handler`, loc);
    else if (value && handler.kind === 'cast') this.report(`nobody waits for a reply to ${handler.name}: write \`next with\``, loc);
    else if (delegated && !handler.ret && this.writesReturns) this.expect(T('Unit'), got, loc, `\`${handler.name}\``);
    else if (value && !handler.ret && this.writesReturns) this.report(`${handler.name} says no type for its reply. Write one after its name, or \`next with\``, loc);
    else if (value) this.expect(handler.ret, got, loc, `the reply to ${handler.name}`);
    else if (handler.from) { /* the reply comes later */ } else if (!changes.length) this.report(`\`next\` also says how the state changes, as in \`next with ${this.cfg.blocks === 'braces' ? '{ count: 1 }' : '(count: 1)'}\`. If nothing changes, write \`return\`. Only a handler with \`from\` can leave that out`, loc);
    else if (handler.ret) this.report(`${handler.name} has to reply with ${this.say(handler.ret)}: write \`reply ... with\``, loc);
    if (delegated && handler?.from) this.report(`\`delegate\` hands over whoever waits, so nothing is left for \`${handler.from}\``, loc);
    if (this.fn) this.fn.returns = true;
    const seen = new Set();
    for (const c of changes) {
      const slot = this.server?.state.find((v) => v.name === c.name);
      const type = this.inferAs(c.value, slot?.ann, scope);
      if (seen.has(c.name)) this.report(`\`${c.name}\` is given twice`, c.value.loc ?? loc);
      seen.add(c.name);
      if (!slot && this.server) this.report(`\`${c.name}\` is not part of the state of ${this.server.name}`, c.value.loc ?? loc);
      else if (slot) this.expect(slot.ann, type, c.value.loc ?? loc, `\`${c.name}\``);
    }
    return null;
  }

  update(node, scope) {
    const object = this.infer(node.object, scope);
    const ctor = node.ctor ? this.ctors.get(node.ctor) : null;
    if (node.ctor && !ctor) return this.report(`\`${node.ctor}\` is not a declared type`, node.loc);
    if (ctor) this.expect(T(ctor.type), object && T(object.name), node.loc, `\`${node.ctor}(..)\``);
    const type = object && this.types.get(object.name);
    if (object && !type) return this.report(`${this.say(object)} has no fields to change`, node.loc);
    const vars = new Map((type?.params ?? []).map((p, i) => [p.name, object.args?.[i] ?? null]));
    const known = ctor ?? (type && this.variantOf(node.object, type, scope));
    for (const { name, value } of node.changes) {
      const field = (known ?? type)?.fields.find((f) => f.name === name);
      const got = this.inferAs(value, fill(field?.ann, vars), scope);
      const hidden = hiddenField(type, field, node.from, this.cfg);
      if (hidden) this.report(hidden, node.loc);
      if (field) this.expect(fill(field.ann, vars), got, value.loc ?? node.loc, `\`${name}\``);
      else if (type) this.report(`${node.ctor ?? object.name} has no field \`${name}\``, node.loc);
    }
    return object ?? (ctor ? T(ctor.type) : null);
  }

  // ---- values that are handed over
  /** Marks variables as gone once their value is on its way to another task. */
  takes(nodes, scope, loc) {
    if (!this.moves) return;
    for (const n of nodes) {
      const v = n.type === 'Ident' ? scope.find(n.name) : null;
      if (v && (['List', 'Map', 'Tuple', 'File'].includes(v.type?.name) || this.types.has(v.type?.name))) { v.moved = loc; this.moved.add(v); }
    }
  }

  /** Each branch starts with what was there before it. Afterwards, whatever one of them took is gone. */
  branches(runs) {
    if (!this.moves) return runs.map((r) => r());
    const before = new Set(this.moved), after = new Set(before), at = new Map();
    const types = runs.map((r) => {
      for (const v of this.moved) if (!before.has(v)) { at.set(v, v.moved); v.moved = null; }
      this.moved = new Set(before);
      const type = r();
      this.moved.forEach((v) => after.add(v));
      return type;
    });
    for (const [v, loc] of at) v.moved ??= loc;
    this.moved = after;
    return types;
  }

  /** What a loop takes from outside is gone the second time. */
  repeated(run, scope) {
    const before = new Set(this.moved);
    run();
    for (const v of this.moved) if (!before.has(v)) { for (let s = scope; s; s = s.parent) for (const [name, own] of s.vars) if (own === v) this.report(`\`${name}\` is moved in a loop, so it is gone in the second iteration`, v.moved); }
  }

  // ---- unused results
  /**
   * Whether a statement is only there for its value, and surely does nothing. Values have to stay as they are for that,
   * and functions of a program can do anything.
   */
  isLost(node) {
    if (this.cfg.mutability !== 'pure_immutable' || this.cfg.unusedName !== 'error') return false;
    const isQuiet = (n) => (n.type === 'Lambda' ? (Array.isArray(n.body) ? n.body : [n.body]).every(isQuiet) : n.type === 'Ident' ? onlyComputes(n.name) || Boolean(this.seen.get(n)) && this.seen.get(n).name !== 'Function' : this.isLost(n));
    switch (node.type) {
      case 'Num': case 'Str': case 'Bool': case 'Template': case 'Html': case 'List': case 'Map': case 'Tuple': case 'Unary': case 'Update': case 'Lambda': case 'Field': return true;
      case 'Ident': return node.name !== 'None';
      case 'Binary': return !['and', 'or', '&&', '||'].includes(node.op) || this.isLost(node.right);
      case 'Pipe': return isQuiet(node.left) && (node.right.type === 'Ident' ? onlyComputes(node.right.name) : this.isLost(node.right));
      case 'Call': return node.callee.type === 'Ident' && (this.ctors.has(node.callee.name) || onlyComputes(node.callee.name) && node.args.every((a) => isQuiet(['Num', 'Str', 'Bool'].includes(a.type) ? a : a.value ?? a)));
      default: return false;
    }
  }

  /** `valued` says whether the last statement is the value of the block. */
  unused(body, valued) {
    body.forEach((node, i) => {
      const used = valued && i === body.length - 1;
      switch (node.type) {
        case 'Fn': case 'Handler': return node.body && this.unused(node.body, this.cfg.returnStyle === 'implicit' && (Boolean(node.ret) || !this.writesReturns));
        case 'ServerDecl': return node.handlers.forEach((m) => this.unused(m.body, !repliesAnytime(this.cfg) && this.cfg.returnStyle === 'implicit' && m.kind !== 'cast'));
        case 'TypeDecl': case 'ImplDecl': return this.unused(node.methods ?? [], false);
        case 'If': this.unused(node.then, used); return node.else && this.unused(Array.isArray(node.else) ? node.else : [node.else], used);
        case 'Match': case 'Receive': case 'Versions': return node.arms.forEach((a) => this.unused(a.body, used));
        case 'Try': this.unused(node.body, false); return this.unused(node.handler, false);
        case 'Block': case 'Using': return this.unused(node.body, used);
        case 'Defer': return this.unused([node.value], false);
        case 'ForIn': case 'CFor': case 'While': case 'Guard': case 'ActorDecl': return this.unused(node.body, false);
        default:
          if (!used && this.isLost(node)) this.report(`nobody uses this value. Give it a name, or write \`${this.cfg.varKeyword === 'none' ? '' : `${this.cfg.varKeyword} `}_ ${this.cfg.assignOp} ...\` to ignore it`, node.loc);
          else if (!used && !inspects(node) && this.seen.get(node)?.name === 'Result') this.report(`this can fail, and nobody looks at the result. Handle it, or write \`${this.cfg.varKeyword === 'none' ? '' : `${this.cfg.varKeyword} `}_ ${this.cfg.assignOp} ...\` to ignore it`, node.loc);
      }
      return undefined;
    });
  }

  // ---- addresses and messages
  get kind() { return this.cfg.actorAddress === 'pid' ? 'Pid' : 'Ref'; }
  /** Whether what leads to an actor has a type of its own. */
  get addresses() { return this.calls || (this.checked && this.cfg.actorAddress === 'registry'); }
  /** An address written as one text can be used like any other text. */
  text(t) { return t?.name === 'Address' && !this.calls ? STRING : t; }
  get leadsFromLeft() { return this.cfg.addressForm === 'path'; }
  get writesTypes() { return hasTypes(this.cfg) && this.cfg.typing === 'static' && this.cfg.inference !== 'full'; }
  /** Without type parameters, the name of an actor stands for its address. */
  leads(t) {
    if (!t || this.cfg.generics !== 'none' || !this.actors.has(t.name)) return t;
    const filed = this.addresses && [...this.registries.values()].some((a) => a?.name === t.name);
    return { ...t, name: filed ? 'Address' : this.kind, args: [T(t.name)] };
  }
  visibly() {
    const registry = this.registries.keys().next().value ?? 'users';
    if (this.calls) return `Ask a registry for an address, as in ${this.cfg.blocks === 'sexpr' ? `(${registry} name)` : `${registry}(name)`}`;
    return `The compiler has to see the registry, as in ${this.leadsFromLeft ? `"${registry}/" ${concatSign(this.cfg)} name` : `name ${concatSign(this.cfg)} "@${registry}"`}`;
  }

  /** The registry a text names in plain sight, at the end that holds it: `"user:" + str(id) + "@users"`. */
  registryIn(node) {
    if (this.calls) return node.type === 'Call' && this.registries.has(node.callee.name) ? node.callee.name : null;
    if (node.type === 'Str') {
      const at = this.leadsFromLeft ? node.value.indexOf('/') : node.value.lastIndexOf('@');
      return at < 0 ? null : this.leadsFromLeft ? node.value.slice(0, at) : node.value.slice(at + 1);
    }
    if (node.type === 'Template' && node.parts.length) return this.registryIn(node.parts.at(this.leadsFromLeft ? 0 : -1));
    return node.type === 'Binary' && node.op === concatOp(this.cfg) ? this.registryIn(this.leadsFromLeft ? node.left : node.right) : null;
  }

  /** `Address[User]` for a text that names a registry, or that begins or ends with such a text. */
  addressOf(node, edge = () => null) {
    if (!this.addresses || this.calls) return null;
    const name = this.registryIn(node);
    if (!this.registries.has(name)) return edge()?.name === 'Address' ? edge() : null;
    return node.type === 'Str' && !splitAddress(node.value, this.cfg) ? null : T('Address', this.registries.get(name));
  }

  /** The type of an address. Literal ones in a registry are looked at closely, so typos are found early. */
  address(node, scope, does) {
    const t = this.leads(this.infer(node, scope));
    if (t?.name === 'String' && this.addresses) return this.unclear(node);
    if (this.cfg.actorAddress === 'registry' && t?.name === 'String') { if (node.type === 'Str') this.literalAddress(node); return null; }
    if (t && !LEADS.has(t.name)) return this.report(`${does} actors, not ${this.say(t)}`, node.loc);
    return t;
  }

  /** A text that may lead anywhere. */
  unclear(node) {
    if (this.calls) return this.report(`a String is no address. ${this.visibly()}`, node.loc);
    const name = this.registryIn(node);
    if (node.type === 'Str') return this.literalAddress(node);
    if (name && !this.registries.has(name)) return this.noRegistry(name, node.loc);
    const actor = [...this.registries.values()].find(Boolean) ?? T('User');
    return this.report(`this is a String, which may lead anywhere. ${this.visibly()}. Parameters and results that hold an address have the type ${this.say(T('Address', actor))}`, node.loc);
  }

  literalAddress({ value, loc }) {
    const parts = splitAddress(value, this.cfg);
    if (!parts) this.report(`${JSON.stringify(value)} is not an address: write ${JSON.stringify(joinAddress('name', 'registry', this.cfg))}`, loc);
    else if (!this.registries.has(parts.registry)) this.noRegistry(parts.registry, loc);
    return null;
  }

  noRegistry(name, loc) { return this.report(`there is no registry called \`${name}\`${this.registries.size ? `, only ${[...this.registries.keys()].join(', ')}` : `. Declare it with \`registry ${name}\``}`, loc); }

  /** `main` can fail where errors are values. Anything else that it returned would be lost. */
  mainReturns(main) {
    const ret = main?.ret;
    if (this.cfg.entryPoint !== 'main' || this.cfg.errors !== 'result' || !ret || ret.name === 'Unit' || (ret.name === 'Result' && (!ret.args[0] || ret.args[0].name === 'Unit'))) return;
    this.report(`\`main\` returns nothing, or \`${this.say(T('Result', UNIT, STRING))}\` if it can fail. Nobody is there to look at ${this.say(ret)}`, main.loc);
  }

  /** Whether this code runs for whoever calls it, so nobody can say which messages may be waiting. */
  get inHelper() { const { type, name } = this.fn?.node ?? {}; return type === 'Fn' && canonicalName(name) !== 'main'; }

  receive(node, scope) {
    const { arms, loc } = node;
    if (!this.checked) return this.arms(arms, null, scope);
    if (this.server) this.report(`${this.server.name} is a server and receives through its handlers`, loc);
    else if (this.inHelper) this.report(`\`receive\` works in an actor${this.cfg.entryPoint === 'main' ? ' and in main' : ' and outside functions'}. In \`${this.fn.node.name}\` nobody can say which messages may arrive`, loc);
    if (this.server || this.inHelper) return this.arms(arms, null, scope);
    const actor = this.fn?.node.type === 'ActorDecl' ? this.fn.node : null;
    const hears = this.cfg.monitoring !== 'none' && (!actor || uses(actor.body, 'Monitor'));
    const all = [...(actor?.messages ?? []), ...(hears ? [{ name: 'Down', params: DOWN.map((name) => ({ name, ann: name === 'who' ? this.anyAddress() : STRING })) }] : [])];
    const names = all.map((m) => m.name).join(', ');
    let unknown = false;
    this.branches(arms.map(({ pattern, body, when }) => () => {
      const inner = new Scope(scope);
      const whole = pattern.type === 'PWhole' ? pattern.pattern : pattern;
      if (whole !== pattern) this.introduce(pattern.name, null, inner, pattern.nameLoc ?? pattern.loc);
      const several = whole.type === 'POr' ? whole.items : [whole];
      const around = this.same;
      several.forEach((p, i) => {
        if (i) this.same = new Map(patternNames(several[0]).map((n) => [n, inner.vars.get(n)]));
        const message = p.type === 'PCtor' && all.find((m) => m.name === p.name);
        if (p.type === 'PBind' || p.type === 'PWild') this.bind(p, null, inner); else if (!message) {
          unknown = true;
          this.report(`${p.type === 'PCtor' ? p.name : 'this'} never arrives here. ${actor ? `${actor.name} accepts ${names || 'nothing: declare its messages with `message Job(n: Int)`'}` : `Only actors accept messages, and ${hears ? 'others just hear Down' : 'nothing else receives any'}`}`, p.loc ?? body[0]?.loc ?? loc);
          p.args?.forEach((a) => this.bind(a, null, inner));
        } else {
          if (p.args.length !== message.params.length) this.report(`${p.name} carries ${message.params.length} value${message.params.length === 1 ? '' : 's'}, not ${p.args.length}`, p.loc);
          p.args.forEach((a, i) => this.bind(a, message.params[i]?.ann ?? null, inner));
        }
      });
      this.same = around;
      this.guard({ when }, inner);
      return this.block(body, inner);
    }));
    if (unknown) return null;
    const accepted = all.map((m) => ({ key: m.name, types: m.params.map((p) => p.ann ?? null) }));
    const missing = this.leftOut(arms, [MESSAGE], (type, found) => (type === MESSAGE ? accepted : this.shapes(type, found))).map(([p]) => `\`${this.shown(p)}\``);
    if (actor && missing.length) this.report(`receive is not exhaustive: ${missing.join(', ')} can arrive as well`, loc);
    return null;
  }

  /** Whether a handler answers on every way through it. A crash or a stop is an answer too. */
  replies(body) {
    const walk = (list) => {
      for (const n of list ?? []) {
        if (n.type === 'Reply' || n.type === 'Finish' || n.type === 'Stop' || n.type === 'Throw' || (n.type === 'Call' && n.callee.name === 'panic')) return 'yes';
        if (n.type === 'Return') return 'no';
        const parts = { If: [n.then, n.else ? [n.else].flat() : []], Match: (n.arms ?? []).map((a) => a.body), Versions: (n.arms ?? []).map((a) => a.body), Guard: [n.body, []], Using: [n.body], Block: [n.body], Try: [n.body, n.handler], ForIn: [n.body, []], CFor: [n.body, []], While: [n.body, []] }[n.type];
        if (!parts) continue;
        const ends = parts.map(walk);
        if (ends.includes('no')) return 'no';
        if (ends.every((e) => e === 'yes')) return 'yes';
      }
      return 'open';
    };
    return walk(body) === 'yes';
  }

  /** What `spawn` and `child` share: the arguments of the actor, and the address it gets. */
  start(node, scope) {
    const { callee, args } = node.value;
    if (this.promises.has(callee.name)) { this.report(`${callee.name} is a protocol, which nothing can start. Start a server that accepts its messages`, node.loc); return; }
    const { params } = this.servers.get(callee.name) ?? this.supervisors.get(callee.name) ?? {};
    if (params) this.args(callee.name, params, args, scope, node.loc);
    else args.forEach((a) => this.infer(a, scope));
    this.takes(args, scope, node.loc);
    if (!node.address) return;
    const at = this.infer(node.address, scope);
    if (!this.addresses) {
      this.expect(STRING, at, node.loc, 'an address');
      if (node.address.type === 'Str') this.literalAddress(node.address);
    } else if (at?.name === 'String') this.unclear(node.address);
    else if (at && at.name !== 'Address') this.report(`an actor is filed under an address, not ${this.say(at)}`, node.loc);
    else if (at?.args[0] && this.promises.has(at.args[0].name)) {
      const why = this.lacks(callee.name, at.args[0].name);
      if (why) this.report(`this registry holds what keeps the protocol ${at.args[0].name}. ${why}`, node.loc);
    } else if (at?.args[0] && at.args[0].name !== callee.name) this.report(`${this.registryIn(node.address) ? `the registry \`${this.registryIn(node.address)}\`` : 'this registry'} holds ${at.args[0].name}, not ${callee.name}`, node.loc);
  }

  supervisorDecl(node, scope) {
    const inner = new Scope(scope, true);
    for (const p of node.params) inner.add(p.name, p.ann);
    const names = new Set();
    for (const c of node.children) {
      const { callee } = c.value;
      if (callee.type !== 'Ident' || !this.actors.has(callee.name)) { this.report(`a supervisor starts actors${callee.name ? `, and \`${callee.name}\` is not one` : ''}`, c.loc); continue; }
      if (c.as && names.has(c.as)) this.report(`${node.name} has two children called \`${c.as}\``, c.loc);
      names.add(c.as);
      this.start(c, inner);
    }
  }

  serverDecl(node, scope) {
    const inner = new Scope(scope, true);
    for (const p of node.params) inner.add(p.name, p.ann);
    const state = new Scope(inner, true);
    for (const v of node.state) {
      const got = this.inferAs(v.value, v.ann, inner);
      if (v.ann) this.expect(v.ann, got, v.loc, `\`${v.name}\``);
      state.vars.set(v.name, { type: v.ann ?? settled(got), mutable: !setsNextState(this.cfg), state: true });
    }
    this.server = node;
    for (const m of node.handlers) {
      if (node.handlers.some((other) => other !== m && sameMessage(this.cfg, other, m) && other.loc.line < m.loc.line)) this.report(`${node.name} handles ${m.name} twice`, m.loc);
      const saved = this.fn, outside = this.generics;
      if (m.typeParams?.length) this.generics = new Map([...outside, ...m.typeParams.map((p) => [p.name, p])]);
      this.fn = { node: m, returns: false };
      const news = m.name === 'Down' ? DOWN.map((what) => (what === 'who' ? this.anyAddress() : STRING)) : [];
      if (m.name === 'Down' && m.params.length !== DOWN.length) this.report(`Down carries ${DOWN.join(' and ')}, not ${m.params.length} value${m.params.length === 1 ? '' : 's'}`, m.loc);
      if (m.name === 'Shutdown' && m.params.length) this.report(`\`Shutdown\` takes nothing, as ${this.cfg.name} sends it when the program is asked to end`, m.loc);
      if (this.isStart(m, node)) {
        if (m.params.length || m.ret) this.report('`on Start` takes nothing and replies nothing, as nobody sends it: it runs once when the server starts. Give it another name if it is a message', m.loc);
        else if (m.from) this.report('nobody waits for a reply to Start', m.loc);
      }
      const byValue = !repliesAnytime(this.cfg);
      const finish = (body, inner) => {
        const result = this.block(body, inner);
        if (m.ret && byValue && this.cfg.returnStyle === 'implicit' && !this.endsEarly(body) && (m.ret.name === 'Unit' || !this.lacksElse(body.at(-1)))) this.expect(m.ret, result, body.at(-1)?.loc ?? m.loc, `the reply to ${m.name}`);
      };
      if (m.name !== 'Down') this.needsTypes(m);
      const types = m.params.map((p, i) => p.ann ?? news[i] ?? null);
      const scopeOf = () => {
        const inner = new Scope(state);
        if (m.from) inner.add(m.from, T('Caller', m.ret ?? UNIT), false);
        return inner;
      };
      if (m.from && m.typeParams?.length) this.report(`${m.name} leaves types open, so its server cannot keep who waits: a state has one type`, m.loc);
      if (m.from && m.params.some((p) => p.name === m.from)) this.report(`\`${m.from}\` is a value of the message already`, m.loc);
      if (versionsOf(m)) this.versions(m, types, scopeOf, finish);
      else {
        const inner = scopeOf();
        m.params.forEach((p, i) => inner.add(p.name, types[i], this.cfg.mutability === 'mutable_default'));
        finish(m.body, inner);
      }
      if (this.checked && !byValue && (m.kind === 'call' || (m.kind === 'on' && m.ret))) { if (!this.replies(m.body)) this.report(`${m.name} does not reply on every way through its handler, so its caller could wait for nothing`, m.loc); } else if (m.kind === 'call' && !this.fn.returns && (!byValue || (m.ret && this.cfg.returnStyle === 'explicit'))) this.report(`the handler for ${m.name} never replies`, m.loc);
      this.fn = saved;
      this.generics = outside;
    }
    this.server = null;
  }

  /** `on Start`, which is no message. The servers of the library have it in every design. */
  isStart(m, server) { return m.name === 'Start' && (server.inLibrary || runsStart(this.cfg)); }

  /** What a message finds at its target, if the compiler checks that. */
  handlerFor(target, node) {
    const name = target?.args?.[0]?.name;
    if (this.supervisors.has(name)) return this.report(`${name} is a supervisor and takes no messages. Send them to its children`, node.loc);
    if (!this.checked || !target) return null;
    // A registry nobody has put an actor in yet, in a language that writes no types.
    if (target.name === 'Address' && target.args.length && !target.args[0]) return null;
    if (!name) return this.report('this can be any actor, so nobody can say what it accepts. Compare it with an address you know', node.loc);
    const accepted = this.protocols.get(name);
    if (!accepted) return null;
    const all = accepted.length ? `It accepts ${accepted.map((x) => x.name).join(', ')}` : 'It accepts no messages';
    const m = node.message;
    const message = m.type === 'Call' || m.type === 'Construct' ? m.callee?.name ?? m.name : m.type === 'Ident' ? m.name : null;
    if (!message || !/^\p{Lu}/u.test(message)) return this.report(`write the message to ${name} where it is sent, so it can be checked. ${all}`, node.loc);
    const named = accepted.filter((x) => x.name === message);
    const count = (m.args ?? []).length;
    const handler = named.length > 1 ? named.find((x) => x.params.length === count) : named[0];
    if (named.length && !handler) return this.report(`${message} carries ${named.map((x) => x.params.length).sort().join(' or ')} values, got ${count}`, node.loc);
    if (!handler && message === 'Start' && this.servers.get(name)?.handlers.some((m) => this.isStart(m, this.servers.get(name)))) return this.report(`nobody sends Start: \`on Start\` of ${name} runs by itself when it starts. ${all}`, node.loc);
    if (!handler) return this.report(`${name} does not accept ${message}. ${all}`, node.loc);
    if (handler.kind === 'cast' && node.type === 'Ask') this.report(`${message} is a cast: it never replies, so do not wait for it`, node.loc);
    if (handler.kind === 'call' && node.type === 'Tell') this.report(`${message} is a call: wait for its reply`, node.loc);
    if (!handler.kind && node.type === 'Ask') this.report(`${name} is not a server, so it cannot answer. Send it an address and let it send a message back`, node.loc);
    return handler;
  }

  /** What Down says about who ended: an address of any kind, which may be a text from a registry. */
  anyAddress() { return this.cfg.actorAddress === 'registry' && !this.checked ? null : T(this.kind); }

  known(name, scope) {
    return scope.find(name) || this.registered.has(name) || this.functions.has(name) || this.ctors.has(name) || this.actors.has(name) || builtin(canonicalName(name), this.cfg);
  }

  undefinedName(name, loc) {
    if (canonicalName(name) === 'free') return this.report('`free` only exists with manual memory management', loc);
    if (this.shares && this.traits.has(name)) return this.report(`\`${name}\` is a trait. Use one of its functions, like \`${name}.${this.traits.get(name)[0].name}\``, loc);
    const home = this.shares && [...this.traits].find(([, list]) => list.some((m) => m.name === name))?.[0];
    if (home) return this.report(`\`${name}\` belongs to the trait \`${home}\`: write \`${home}.${name}\``, loc);
    return this.report(foreignWordHint(name, this.cfg) ?? `\`${name}\` is not defined`, loc);
  }

  ident(node, scope) {
    if (this.isReader(node)) return this.report(`call \`${node.name}\` where its result has a type, so that it is known what to read`, node.loc);
    const v = scope.find(node.name);
    if (v?.moved && this.moved.has(v)) this.report(movedMessage(node.name, v.moved), node.loc);
    if (v) return v.type;
    if (this.calls && this.registries.has(node.name)) return T('Function', STRING, T('Address', this.registries.get(node.name)));
    if (node.name === 'self' && this.cfg.concurrency === 'actors') { const own = this.server?.name ?? (this.fn?.node.type === 'ActorDecl' ? this.fn.node.name : null); return this.checked ? T(this.kind, ...(own ? [T(own)] : [])) : T('Pid'); }
    if (this.registered.has(node.name)) return this.registered.get(node.name);
    if (!this.known(node.name, scope)) return this.undefinedName(node.name, node.loc);
    const ctor = this.ctors.get(node.name);
    if (ctor && !ctor.fields.length) return ctor.params?.length ? null : T(ctor.type);
    const constant = builtin(canonicalName(node.name), this.cfg)?.constant;
    if (constant && !this.functions.has(node.name)) return constant.t;
    const fn = this.functions.get(node.name);
    if (fn?.inLibrary && node.name.startsWith('assets.')) return this.report(notWrittenOut(node.name.slice('assets.'.length)), node.loc);
    return fn && this.counted.get(node.name)?.length === 1 ? this.functionType(fn) : T('Function');
  }

  assign(node, scope) {
    const got = this.infer(node.value, scope);
    if (node.target.type === 'Ident') {
      const v = scope.find(node.target.name);
      if (v) this.reassign(v, node.target.name, got, node.loc);
      else this.undefinedName(node.target.name, node.loc);
      return UNIT;
    }
    const want = this.infer(node.target, scope);
    if (want) this.inRange(node.value, want);
    this.expect(want, got, node.loc, 'this location');
    const root = heldBy(node.target, this.byField);
    if (root.type === 'Field') {
      const holder = this.types.get(this.seen.get(root.object)?.name);
      const field = holder?.fields.find((f) => f.name === root.name);
      if (field && !field.mutable) this.report(fixedField(root.name, holder.name, this.cfg), node.loc);
    }
    const v = root.type === 'Ident' ? scope.find(root.name) : null;
    if (v && !v.mutable) this.report(immutableMessage(root.name, this.cfg), node.loc);
    return UNIT;
  }

  binary(node, scope) {
    const { op, loc } = node;
    let [left, right] = [this.infer(node.left, scope), this.infer(node.right, scope)];
    if (isLiteral(node.left) && this.isNumber(right)) { this.inRange(node.left, right); left = right; } else if (isLiteral(node.right) && this.isNumber(left)) { this.inRange(node.right, left); right = left; }
    const address = op === concatOp(this.cfg) ? this.addressOf(node, () => (this.leadsFromLeft ? left : right)) : null;
    if (address) { for (const t of [left, right]) if (t && t.name !== 'String' && t.name !== 'Address') return this.report(`cannot apply \`${concatSign(this.cfg)}\` to ${this.say(bare(left) ?? null)} and ${this.say(bare(right) ?? null)}; convert with str(...)`, loc); return address; }
    const [a, b] = [left, right].map((t) => (op === '==' || op === '!=' ? t : this.text(t)));
    if (op === '&&' || op === '||') {
      for (const t of [a, b]) if (t && t.name !== 'Bool') this.report(`\`${op}\` needs Bool, got ${this.say(t)}`, loc);
      return BOOL;
    }
    if (op === '==' || op === '!=') {
      const maybe = this.addresses && [a, b].some((t) => t?.name === 'Ref' && !t.args.length);
      const apart = this.apart(a, b, loc);
      if (apart) return BOOL;
      if (a && b && !maybe && a.name !== 'Null' && b.name !== 'Null' && !this.compatible(bare(a), bare(b)) && !this.compatible(bare(b), bare(a))) this.report(`${this.say(a)} and ${this.say(b)} are never equal`, loc);
      return BOOL;
    }
    if (op === '??') return a?.name === 'Null' ? b : bare(a) ?? null;
    const both = a && b;
    const ability = ['<', '>', '<=', '>='].includes(op) ? 'Ord' : 'Num';
    for (const t of [a, b]) {
      const own = t && this.generics.get(t.name);
      if (own && !own.bounds.includes(ability)) return this.report(this.askFor(own.name, ability, op), loc) ?? (ability === 'Ord' ? BOOL : null);
    }
    if (both && this.generics.has(a.name) && a.name === b.name) return ability === 'Ord' ? BOOL : bare(a);
    if (ability === 'Ord') {
      if (this.apart(a, b, loc)) return BOOL;
      const goes = both && (this.isNumber(a) ? this.isNumber(b) : a.name === b.name && this.hasAbility(a, 'Ord') && this.hasAbility(b, 'Ord'));
      if (both && !goes) this.report(`cannot compare ${this.say(a)} with ${this.say(b)}`, loc);
      return BOOL;
    }
    const joins = op === concatOp(this.cfg);
    const fits = (t) => (op !== '<>' && this.isNumber(t)) || (joins && ['String', 'List', 'Bytes'].includes(t.name));
    const clash = both && !(this.isNumber(a) && this.isNumber(b)) && a.name !== b.name;
    if ((a && !fits(a)) || (b && !fits(b)) || clash) {
      const hint = both ? joinHint(op, a.name, b.name, this.cfg) : '';
      return this.report(`cannot apply \`${op === '<>' ? concatSign(this.cfg) : op}\` to ${this.say(bare(a) ?? null)} and ${this.say(bare(b) ?? null)}${hint}`, loc);
    }
    if (!both) return null;
    if (this.apart(a, b, loc)) return null;
    if (joins && a.name === 'List') { this.expect(a, b, loc, 'this list'); return a.args?.[0] ? a : b; }
    for (const wide of ['Decimal', 'Float']) if (a.name === wide || b.name === wide) return T(wide);
    if (op === '/' && this.cfg.division === 'float') return FLOAT;
    return settled(bare(a));
  }

  /** Reports two types of numbers that do not go together by themselves. */
  apart(a, b, loc) {
    if (!this.isNumber(a) || !this.isNumber(b) || a.name === b.name || (a.nullable || b.nullable)) return false;
    const names = [a.name, b.name];
    if (this.cfg.numberMix === 'auto' && names.includes('Int') && (names.includes('Float') || names.includes('Decimal'))) return false;
    this.report(`${a.name} and ${b.name} do not mix by themselves. Convert one of them, as in ${conversion(a.name, b.name, (n) => convertName(n, this.cfg.naming))}`, loc);
    return true;
  }

  askFor(name, ability, op) {
    const doing = `\`${name}\` can be any type, so \`${op}\` may not work on it`;
    return this.cfg.bounds === 'named' ? `${doing}. Ask for it in the signature: ${this.cfg.blocks === 'sexpr' ? `(${name} ${ability})` : `${name}: ${ability}`}` : `${doing}. Take a function that does it as a parameter`;
  }

  /** Checks arguments, and fills `vars` with what the type parameters stand for. */
  args(name, params, args, scope, loc, vars = new Map()) {
    const least = params.findLastIndex((p) => !p.default) + 1;
    if (args.length > params.length || args.length < least) {
      args.forEach((a) => a && this.infer(a, scope));
      return this.report(`\`${name}\` takes ${least === params.length ? '' : `${least} to `}${params.length} argument${params.length === 1 ? '' : 's'}, got ${args.length}`, loc);
    }
    // Functions go last: what they get depends on the other arguments.
    const order = [...args.keys()].sort((a, b) => (args[a]?.type === 'Lambda') - (args[b]?.type === 'Lambda') || a - b);
    for (const i of order) {
      const [node, { ann, name: param }] = [args[i], params[i]];
      if (!node) continue;
      const got = this.typeValue(node, ann, scope) ?? this.asValue(node, fill(ann, vars), scope) ?? this.inferAs(node, fill(ann, vars), scope);
      this.oneType(node);
      if (!ann) continue;
      const what = `\`${param}\` in \`${name}\``;
      this.learn(ann, got, vars);
      if (ann.borrow && got && !got.borrow && node.type === 'Ident') this.report(`${what} expects a borrow: pass \`&${node.name}\``, node.loc);
      else this.expect(fill(ann, vars), got, node.loc ?? loc, what);
    }
    return null;
  }

  /** The type of a generic function that is handed on, for whatever it is going to get. */
  asValue(node, want, scope) {
    if (!this.shares || node.type !== 'Ident' || want?.name !== 'Function' || scope.find(node.name)) return null;
    const fn = this.functions.get(node.name);
    if (!fn?.typeParams?.length || this.counted.get(node.name)?.length !== 1 || inputs(fn).length !== want.args.length - 1) return null;
    const vars = new Map(fn.typeParams.map((p) => [p.name, null]));
    inputs(fn).forEach((p, i) => this.learn(p.ann, want.args[i], vars));
    for (const p of fn.typeParams) for (const b of p.bounds) if (this.traits.has(b) && vars.get(p.name) && !this.hasAbility(vars.get(p.name), b)) this.report(`\`${fn.name}\` does not work with ${this.say(vars.get(p.name))}: ${this.lacksImpl(vars.get(p.name), b)}`, node.loc);
    return T('Function', ...inputs(fn).map((p) => fill(p.ann, vars)), fill(this.returned(fn), vars));
  }

  /** A function without a return type gives nothing back, unless the language works it out or leaves it open. */
  get writesReturns() { return hasTypes(this.cfg) && this.cfg.typing === 'static' && this.cfg.returnArrow !== 'none' && this.cfg.inference !== 'full'; }
  returned(fn) { return fn.async ? T('Future', fn.ret ?? null) : fn.ret ?? (this.writesReturns && fn.vis !== 'priv' && (fn.body || fn.inLibrary) ? UNIT : null); }

  signature(fn, args, scope, loc, self = null, callee = null) {
    const own = self && this.types.get(self.name)?.params;
    const vars = new Map([...(own ?? []).map((p, i) => [p.name, self.args?.[i] ?? null]), ...(fn.typeParams ?? []).map((p) => [p.name, null])]);
    this.args(fn.name, fn.params.filter((p) => p.name !== 'self'), args, scope, loc, vars);
    for (const p of fn.typeParams ?? []) {
      const type = vars.get(p.name);
      for (const b of p.bounds) if (type && !this.hasAbility(type, b)) this.report(this.shares && this.traits.has(b) ? `\`${fn.name}\` does not work with ${this.say(bare(type))}: ${this.lacksImpl(type, b)}` : `\`${fn.name}\` needs a type that ${ABILITIES[b] ? `can ${ABILITIES[b].can}, and ${this.say(type)} cannot` : `is ${b}, and ${this.say(type)} is not`}`, loc);
    }
    if (this.reads && callee && hasServices(this.cfg)) callee.binds = new Map([...(callee.binds ?? []), ...[...vars].filter(([, t]) => t)]);
    if (this.cfg.bounds === 'late' && fn.typeParams?.length && fn.body && [...vars.values()].every(Boolean)) this.instantiate(fn, vars, loc);
    return fill(this.returned(fn), vars);
  }

  /** `math.pow`: an exponent is an integer, or a Float where the number is one too. */
  power([number, exponent], scope, loc) {
    const [n, e] = [number, exponent].map((x) => this.infer(x, scope));
    if (!n || !e) return null;
    if (!this.hasAbility(bare(n), 'Num')) return this.report(`\`math.pow\` needs a type that can be calculated with, and ${this.say(bare(n))} cannot`, loc);
    if (n.name === 'Float' || e.name === 'Float') return this.binary({ type: 'Binary', op: '*', left: number, right: exponent, loc }, scope);
    return e.name === 'Int' ? bare(n) : this.report(`the exponent of \`math.pow\` is an Int or a Float, not ${this.say(e)}`, loc);
  }

  /** Late bounds: checks a generic function once more for the types it is called with. */
  instantiate(fn, vars, loc) {
    const types = [...vars.values()].map((t) => this.say(t)).join(', ');
    const key = `${fn.name} ${types}`;
    if (this.instances.has(key) || this.instances.size > 50) return;
    this.instances.add(key);
    const { errors, instance, fn: outer, server } = this;
    Object.assign(this, { errors: [], instance: vars });
    this.function(fn, this.top);
    const [problem] = this.errors;
    Object.assign(this, { errors, instance, fn: outer, server });
    if (problem) this.report(`\`${fn.name}\` does not work with ${types}: ${problem.message}, on line ${problem.line}`, loc);
  }

  /** Puts named arguments in the order of the parameters. Left out ones stay empty. */
  inOrder(name, params, args, loc) {
    if (this.cfg.callStyle !== 'named') { this.report(`functions in ${this.cfg.name} take their arguments by position`, loc); return null; }
    const out = [];
    for (const [i, a] of args.entries()) {
      const at = a.name ? params.findIndex((p) => p.name === a.name) : i;
      if (at === -1) { this.report(`\`${name}\` has no parameter \`${a.name}\``, a.value.loc ?? loc); return null; }
      if (at in out) { this.report(`\`${params[at].name}\` is given twice`, a.value.loc ?? loc); return null; }
      out[at] = a.value;
    }
    const missing = params.filter((p, i) => !(i in out) && !p.default).map((p) => `\`${p.name}\``);
    if (missing.length) { this.report(`\`${name}\` needs ${missing.join(', ')}`, loc); return null; }
    return Array.from({ length: Math.max(out.length, params.findLastIndex((p) => !p.default) + 1) }, (_, i) => out[i] ?? null);
  }

  call(node, scope) {
    const { callee, args, loc } = node;
    if (callee.type !== 'Ident') {
      const t = this.infer(callee, scope);
      if (t?.name === 'Function') return this.callValue('this function', t, args, scope, loc);
      args.forEach((a) => this.infer(a, scope));
      if (t) this.report(`${this.say(t)} is not callable`, loc);
      return null;
    }
    const { name } = callee;
    // `U64(18446744073709551615)`: a number that stands there never has to be an Int.
    if (name !== 'Int' && this.numbers.has(name) && args.length === 1 && args[0].type === 'Num' && typeof args[0].value === 'bigint') return this.inferAs(args[0], T(name), scope);
    if (this.isReader(callee)) return this.reading(callee, args, scope, loc);
    const local = scope.find(name);
    if (local) {
      if (local.type?.name === 'Function') return this.callValue(name, local.type, args, scope, loc);
      args.forEach((a) => this.infer(a, scope));
      if (local.type) this.report(`\`${name}\` is ${this.say(local.type)}, not a function`, loc);
      return null;
    }
    if (this.calls && this.registries.has(name)) {
      this.args(name, [{ name: 'name', ann: STRING }], args, scope, loc);
      return T('Address', this.registries.get(name));
    }
    if (this.functions.has(name)) {
      const fn = this.functionFor(name, args.length);
      if (fn && READERS.has(name)) return this.readingLibrary(callee, fn, args, scope, loc);
      if (fn && name === 'reflection.note') return this.noteOn(args, scope, loc);
      if (fn?.inLibrary && name.startsWith('assets.')) return this.asset(fn, args, scope, loc);
      if (fn?.inLibrary && name === 'math.pow') return this.power(args, scope, loc);
      if (fn) return this.signature(fn, args, scope, loc, null, fn.typeParams?.length ? callee : null);
      args.forEach((a) => this.infer(a, scope));
      return this.wrongCount(name, args.length, loc);
    }
    if (this.ctors.has(name)) {
      const ctor = this.ctors.get(name);
      return this.made(ctor, (vars) => this.args(name, ctor.fields, args, scope, loc, vars));
    }
    const isMethod = [...this.methods.values()].some((m) => m.has(name));
    if (isMethod && args.length) return this.methodCall({ object: args[0], name, args: args.slice(1), loc }, scope);
    return this.builtinCall(name, args, scope, loc);
  }

  /** The type of a new value, with whatever its arguments say about the type parameters. */
  made(ctor, check) {
    const vars = new Map((ctor.params ?? []).map((p) => [p.name, null]));
    check(vars);
    return T(ctor.type, ...vars.values());
  }

  callValue(name, type, args, scope, loc) {
    if (!type.args.length) { args.forEach((a) => this.infer(a, scope)); return null; }
    this.args(name, type.args.slice(0, -1).map((ann, i) => ({ name: `argument ${i + 1}`, ann })), args, scope, loc);
    return type.args.at(-1);
  }

  /** `args` are nodes, or a finished type for the object of a method call. */
  builtinCall(name, args, scope, loc, object) {
    const spec = builtin(canonicalName(name), this.cfg);
    const key = spec?.key ?? canonicalName(name);
    if (!spec) return this.actors.has(name) ? this.report(`\`${name}\` is an actor: start it with spawn`, loc) : this.undefinedName(name, loc);
    if (spec.constant) return this.report(`\`${name}\` is no function: write it without parentheses`, loc);
    const given = object === undefined ? [] : [object];
    if (given.length + args.length < spec.min || given.length + args.length > (spec.max ?? Infinity)) {
      args.forEach((a) => this.infer(a, scope));
      return this.report(`\`${name}\` takes ${spec.min === spec.max ? spec.min : `at least ${spec.min}`} argument${spec.min === 1 ? '' : 's'}, got ${given.length + args.length}`, loc);
    }
    if (key === 'registered' && this.addresses && args.length) {
      const [node] = args;
      if (this.calls) return node.type === 'Ident' && this.registries.has(node.name) && !scope.find(node.name) ? T('List', T('Address', this.registries.get(node.name))) : this.report(`\`${name}\` needs a registry${this.registries.size ? `, like ${this.registries.keys().next().value}` : ''}`, node.loc ?? loc);
      this.fits(name, STRING, this.infer(node, scope), loc);
      if (node.type !== 'Str') return T('List', T('Address'));
      return this.registries.has(node.value) ? T('List', T('Address', this.registries.get(node.value))) : this.noRegistry(node.value, node.loc ?? loc);
    }
    if (key === 'addressas') {
      const from = this.address(args[0], scope, `\`${name}\` works on`);
      const to = args[1].type === 'Ident' && !scope.find(args[1].name) && this.actors.has(args[1].name) ? args[1].name : null;
      if (!to) return this.report(`\`${name}\` needs the name of a server or a protocol`, args[1].loc ?? loc);
      const known = from?.args?.[0]?.name;
      const why = known && !this.promises.has(known) && known !== to ? (this.promises.has(to) ? this.lacks(known, to) : `It always leads to ${known}`) : null;
      return why ? this.report(`this ${this.say(from)} is never one of ${to}. ${why}`, loc) : this.optional(leadsTo(this.cfg, to));
    }
    if (key === 'replycaller') {
      const to = this.infer(args[0], scope);
      if (to && to.name !== 'Caller') return this.report(`\`${name}\` works on a Caller, got ${this.say(to)}`, loc);
      const wants = to?.args?.[0];
      if (wants?.name === 'Unit' && args.length > 1) return this.report(`nobody waits for a value here: write \`${name}(caller)\``, loc);
      if (wants && wants.name !== 'Unit' && args.length < 2) return this.report(`\`${name}\` also needs the reply, which is ${this.say(wants)}`, loc);
      if (args.length > 1) this.expect(wants, this.inferAs(args[1], wants, scope), args[1].loc ?? loc, `the reply in \`${name}\``);
      return BOOL;
    }
    if (key === 'alive' && this.checked && args.length) { this.address(args[0], scope, `\`${name}\` works on`); return BOOL; }
    if (spec.t && !spec.many) return this.standard(name, key, spec, given, args, scope, loc);
    const types = [...given, ...args.map((a) => this.infer(a, scope))];
    const [first] = types;
    if (key === 'print') return UNIT;
    if (key === 'some') return T('Option', first);
    if (key === 'ok' && !types.length) return T('Result', UNIT, null);
    if (key === 'ok') return T('Result', first, null);
    if (key === 'err') return T('Result', null, first);
    if (key === 'channel') return T('Channel', null);
    if (key === 'unwrap' || key === 'unwrapor') {
      if (first && first.name !== 'Option' && first.name !== 'Result') return this.report(`cannot unwrap ${this.say(first)}`, loc);
      if (key === 'unwrapor' && first?.args?.[0]) this.expect(first.args[0], types[1], loc, `the other value in \`${name}\``);
      return first?.args?.[0] ?? null;
    }
    return key === 'alive' ? BOOL : null;
  }

  /** A function of the standard library, checked against the signature it is documented with. */
  standard(name, key, spec, given, args, scope, loc) {
    const [params, result] = spec.t;
    const vars = new Map([...params, result].flatMap((t) => [...variablesIn(t?.maybe ?? t?.fallible ?? t)]).map((v) => [v, null]));
    if (given.length) { this.learn(params[0], given[0], vars); if (!spec.from?.includes(given[0]?.name) && !(key === 'remove' && given[0]?.name === 'Set') && !this.fits(name, fill(params[0], vars), given[0], loc)) { args.forEach((a) => this.infer(a, scope)); return null; } }
    const rest = params.slice(given.length, given.length + args.length);
    const takes = (i, got) => i === 0 && got && spec.from?.includes(got.name);
    const order = [...args.keys()].sort((a, b) => (args[a].type === 'Lambda') - (args[b].type === 'Lambda') || a - b);
    const types = given.map((t) => this.text(t));
    for (const i of order) {
      const got = this.asValue(args[i], fill(rest[i], vars), scope) ?? this.inferAs(args[i], fill(rest[i], vars), scope);
      types[given.length + i] = this.text(got);
      if (spec.limit === i && got?.name === 'Infinity') continue;
      this.learn(rest[i], got, vars);
      if (takes(given.length + i, got) || (key === 'remove' && types[0]?.name === 'Set')) continue;
      if (key !== 'min' && key !== 'max' && key !== 'div' && !this.fits(name, fill(rest[i], vars), got, args[i].loc ?? loc)) return null;
    }
    const [first] = types;
    if (key === 'tableadd' && first?.args?.[1]) {
      const sum = first.args[1];
      if (this.generics.has(sum.name) ? !this.generics.get(sum.name).bounds.includes('Num') : !this.hasAbility(sum, 'Num')) return this.report(this.generics.has(sum.name) ? this.askFor(sum.name, 'Num', name) : `\`${name}\` needs values that can ${ABILITIES.Num.can}, not ${this.say(sum)}`, loc);
    }
    if (spec.of) {
      const about = first?.name === 'List' ? first.args?.[0] : first;
      const able = types.slice(0, key === 'min' || key === 'max' ? 2 : 1).map((t) => (t?.name === 'List' ? t.args?.[0] : t));
      const generic = able.find((t) => t && this.generics.has(t.name) && !this.generics.get(t.name).bounds.includes(spec.of));
      if (generic) return this.report(this.askFor(generic.name, spec.of, name), loc);
      if (about && !able.every((t) => !t || this.hasAbility(t, spec.of))) return this.report(`\`${name}\` needs values that can ${ABILITIES[spec.of].can}, not ${this.say(first)}`, loc);
      if ((key === 'min' || key === 'max') && able.every(Boolean)) {
        const [one, two] = [isLiteral(args.at(-2)) ? 1 : 0, isLiteral(args.at(-1)) ? 0 : 1].map((i) => able[i]);
        if (this.apart(one, two, loc)) return null;
        if (this.isNumber(able[0]) && this.isNumber(able[1])) return this.unify(able);
      }
      if ((key === 'min' || key === 'max') && able.every(Boolean) && able[0].name !== able[1].name) return this.report(`cannot compare ${this.say(able[0])} with ${this.say(able[1])}`, loc);
    }
    if (key === 'div') {
      if (types.some((t) => t && !/^(Int|[IU]\d+)$/.test(t.name))) return this.report(`\`${name}\` needs two integers`, loc);
      const [a, b] = [isLiteral(args.at(-2)) ? types[1] : types[0], isLiteral(args.at(-1)) ? types[0] : types[1]];
      return this.apart(a, b, loc) ? null : settled(a) ?? INT;
    }
    if (key === 'remove' && first?.name === 'Set') { this.expect(first.args?.[0], types[1], loc, 'this set'); return first; }
    if (key === 'contains' && first?.name === 'Set') { this.expect(first.args?.[0], types[1], loc, 'this set'); return BOOL; }
    if (['length', 'len', 'isempty'].includes(key) && first && !['List', 'String', 'Map', 'Set', 'Bytes'].includes(first.name)) return this.report(`${this.say(first)} has no length`, loc);
    if (key === 'contains' && first && !['List', 'String'].includes(first.name)) return this.report(`cannot search in ${this.say(first)}`, loc);
    if (key === 'get') return this.element(first, types[1], loc, false) && this.optional(this.element(first, null, loc, false));
    const type = result?.maybe ? this.optional(fill(result.maybe, vars)) : result?.fallible ? this.fallible(fill(result.fallible, vars)) : fill(result, vars);
    return spec.waits && this.cfg.concurrency === 'async_await' ? T('Future', type) : type;
  }

  fits(name, want, got, loc) {
    if (this.compatible(want, got)) return true;
    if (want.name === 'List' && got.name !== 'List') this.report(`\`${name}\` works on lists, got ${this.say(got)}`, loc);
    else this.expect(want, got, loc, `\`${name}\``);
    return false;
  }

  methodCall(node, scope) {
    const object = this.infer(node.object, scope);
    const type = object && this.types.get(object.name);
    if (type) {
      const method = this.findMethod(object.name, node.name);
      if (method) {
        const params = method.params.filter((p) => p.name !== 'self');
        const args = node.names ? this.inOrder(node.name, params, node.args.map((value, i) => ({ name: node.names[i], value })), node.loc) : node.args;
        return args && this.signature(method, args, scope, node.loc, object);
      }
      const stored = type.fields.find((f) => f.name === node.name);
      if (stored?.ann?.name === 'Function') return this.callValue(node.name, fill(stored.ann, new Map((type.params ?? []).map((p, i) => [p.name, object.args?.[i] ?? null]))), node.args, scope, node.loc);
      node.args.forEach((a) => this.infer(a, scope));
      return stored ? null : this.report(`${object.name} has no method \`${node.name}\``, node.loc);
    }
    // What a trait or interface promises can be called on every value of that type.
    const bounds = this.generics.get(object?.name)?.bounds ?? (this.traits.has(object?.name) ? [object.name] : null);
    const promised = bounds?.map((b) => (this.traits.get(b) ?? []).find((m) => m.name === node.name) ?? this.findMethod(b, node.name)).find(Boolean);
    if (promised) return this.signature(promised, node.args, scope, node.loc);
    if (node.names) this.report(`\`${node.name}\` takes its arguments by position`, node.loc);
    if (onlyFunctions(this.cfg) || !builtin(canonicalName(node.name), this.cfg)) {
      node.args.forEach((a) => this.infer(a, scope));
      return object ? this.report(`${this.say(bare(object))} has no method \`${node.name}\`${asFunction(node.name, object.name, this.cfg)}`, node.loc) : null;
    }
    return this.builtinCall(node.name, node.args, scope, node.loc, object ?? null);
  }

  construct(node, scope) {
    const ctor = this.ctors.get(node.name);
    const named = !ctor && this.functions.has(node.name) && !scope.find(node.name);
    const fn = named && this.functionFor(node.name, node.args.length, node.args.map((a) => a.name).filter(Boolean));
    if (named && !fn) { node.args.forEach((a) => this.infer(a.value, scope)); return this.wrongCount(node.name, node.args.length, node.loc); }
    if (fn) {
      const args = this.inOrder(node.name, fn.params, node.args, node.loc);
      if (args) return this.signature(fn, args, scope, node.loc);
      node.args.forEach((a) => this.infer(a.value, scope));
      return null;
    }
    if (!ctor) {
      node.args.forEach((a) => this.infer(a.value, scope));
      if (scope.find(node.name) || builtin(canonicalName(node.name), this.cfg)) return node.args.some((a) => a.name) ? this.report(`\`${node.name}\` takes its arguments by position`, node.loc) : null;
      return builtin(canonicalName(node.name), this.cfg) ? null : this.report(`\`${node.name}\` is not a declared type`, node.loc);
    }
    if (!node.args.some((a) => a.name)) {
      return this.made(ctor, (vars) => this.args(node.name, ctor.fields, node.args.map((a) => a.value), scope, node.loc, vars));
    }
    const type = this.made(ctor, (vars) => {
      for (const a of node.args) {
        const field = ctor.fields.find((f) => f.name === a.name);
        const got = this.inferAs(a.value, fill(field?.ann, vars), scope);
        this.learn(field?.ann, got, vars);
        if (!field) this.report(`${node.name} has no field \`${a.name}\``, a.value.loc ?? node.loc);
        else this.expect(fill(field.ann, vars), got, a.value.loc ?? node.loc, `\`${a.name}\``);
      }
    });
    const missing = ctor.fields.filter((f) => !node.args.some((a) => a.name === f.name)).map((f) => `\`${f.name}\``);
    if (missing.length) this.report(`${node.name} is missing ${missing.join(', ')}`, node.loc);
    return type;
  }

  field(node, scope) {
    if (hasFieldValues(this.cfg) && node.object.type === 'Ident' && this.generics.has(node.object.name) && !scope.find(node.object.name)) return this.report(`\`${node.object.name}\` can be any type, so nobody knows whether it has a field \`${node.name}\`. \`reflection.fields\` lists those that it has`, node.loc);
    const object = this.leads(this.infer(node.object, scope));
    if (!object) return null;
    const supervisor = this.supervisors.get(object.name === 'Ref' || object.name === 'Pid' ? object.args?.[0]?.name : null);
    if (supervisor) {
      const child = supervisor.children.find((c) => c.as === node.name);
      return child ? T(object.name, T(child.value.callee.name)) : this.report(`${supervisor.name} has no child called \`${node.name}\``, node.loc);
    }
    if (this.calls && object.name === 'Address') return node.name === 'name' ? STRING : this.report(`an address has nothing but a \`name\``, node.loc);
    if (object.name === 'Ref' && node.name === 'name') return STRING;
    if ((object.name === 'Pid' || object.name === 'Ref') && !object.args?.length) return null;
    const type = this.types.get(object.name);
    if (type) {
      const field = type.fields.find((f) => f.name === node.name);
      const hidden = hiddenField(type, field, node.from, this.cfg);
      if (hidden) return this.report(hidden, node.loc);
      const own = field ?? this.variantOf(node.object, type, scope)?.fields.find((f) => f.name === node.name);
      if (own) return fill(own.ann, new Map((type.params ?? []).map((p, i) => [p.name, object.args?.[i] ?? null]))) ?? null;
      const some = type.variants?.filter((v) => v.fields.some((f) => f.name === node.name)).map((v) => v.name);
      return this.report(some?.length ? `only ${some.join(', ')} ${some.length === 1 ? 'has' : 'have'} \`${node.name}\`, so look first which ${object.name} it is` : `${object.name} has no field \`${node.name}\``, node.loc);
    }
    if (object.name === 'Response') return { status: INT, url: STRING, body: this.cfg.bytesType === 'own' ? BYTES : STRING }[node.name] ?? this.report(`Response has no field \`${node.name}\``, node.loc);
    if (object.name === 'Error') return node.name === 'message' ? null : this.report(`Error has no field \`${node.name}\``, node.loc);
    return this.report(`${this.say(bare(object))} has no field \`${node.name}\``, node.loc);
  }

  /** The variant of what a name stands for, if a pattern has looked at that: `Online(..) as o`. */
  variantOf(node, type, scope) {
    const v = node.type === 'Ident' ? scope.find(node.name) : null;
    const ctor = v?.variant && !v.mutable ? this.ctors.get(v.variant) : null;
    return ctor && (ctor.type === type.name || this.hasShape(type.name, v.variant)) ? ctor : null;
  }

  /** A page, in which no value may become anything but text. */
  html(node, scope) {
    const own = this.types.has('html.Html') ? 'html.Html' : 'Html';
    const { places, open } = layoutOf(node.parts);
    const is = { isHtml: (t) => t?.name === own, isNumber: (t) => this.isNumber(t), isNew: (t) => Boolean(this.types.get(t.name)?.distinct) };
    node.parts.forEach((part, i) => {
      if (places[i].text !== undefined) return;
      const type = this.infer(part, scope);
      const why = type && whyNotHere(places[i], type, (t) => this.say(t), is);
      if (why) this.report(why, part.loc ?? node.loc);
    });
    if (open) this.report(`this HTML ${open}. Whatever stands behind it in the page would get into it`, node.loc);
    return T(own);
  }

  /** `User.age`: the field itself. What is compared with it is the value, so an Option around its type is taken off. */
  fieldAlone(node) {
    const type = this.types.get(node.of);
    const fields = !type || type.distinct ? null : type.kind === 'adt' ? (type.variants.length === 1 && type.variants[0].name === type.name ? type.variants[0].fields : null) : type.fields;
    if (!fields) return this.report(`\`${node.of}\` is no struct, so there is no field \`${node.of}.${node.name}\``, node.loc);
    const field = fields.find((f) => f.name === node.name);
    const hidden = hiddenField(type, field, node.from, this.cfg);
    if (hidden || !field) return this.report(hidden ?? `${node.of} has no field \`${node.name}\``, node.loc);
    const open = new Map((type.params ?? []).map((p) => [p.name, null]));
    const held = fill(field.ann, open);
    return T(this.types.has('reflection.FieldOf') ? 'reflection.FieldOf' : 'FieldOf', T(node.of, ...open.values()), held?.name === 'Option' ? held.args[0] : held);
  }

  // ---- pattern matching
  match(node, scope) {
    const subject = this.infer(node.subject, scope);
    const result = this.oneOf(node, this.arms(node.arms, subject, scope));
    if (this.cfg.matching === 'match') {
      const missing = this.leftOut(node.arms, [subject]).map(([p]) => `\`${this.shown(p)}\``);
      if (missing.length) this.report(`match is not exhaustive: ${missing.join(', ')} not covered`, node.loc);
    }
    return result;
  }

  arms(arms, subject, scope) {
    const types = this.branches(arms.map((arm) => () => {
      const inner = new Scope(scope);
      this.bind(arm.pattern, subject, inner);
      this.guard(arm, inner);
      return this.block(arm.body, inner);
    }));
    return types.filter((_, i) => !this.endsEarly(arms[i].body));
  }

  isWhole(t) { return this.isNumber(t) && t.name !== 'Float' && t.name !== 'Decimal'; }

  /** A number in the source has to fit in its part of the bytes. */
  fitsUnit(node, unit) {
    if (unit?.name !== 'Bits') { this.inRange(node, unit && T(unit.name)); return; }
    if (isLiteral(node) && (literalValue(node) < 0n || literalValue(node) >> BigInt(unit.size))) this.report(`${literalValue(node)} does not fit in ${unit.size} bit${unit.size === 1 ? '' : 's'}`, node.loc);
  }

  bind(p, type, scope) {
    if (p.type === 'PJoin' || p.type === 'PBytes') {
      const own = p.type === 'PJoin' && typeof (p.before ?? p.after) === 'string' ? STRING : BYTES;
      if (type && !this.compatible(bare(type), own)) this.report(`this is ${this.say(type)}, which is never ${this.say(own)}`, p.loc);
      p.items.forEach((x, i) => {
        const unit = p.units?.[i];
        if (x.type === 'PLiteral') { if (unit) this.fitsUnit({ type: 'Num', value: x.value, loc: x.loc }, unit); return; }
        const sizes = (n) => { if (n.type === 'Binary') { sizes(n.left); sizes(n.right); } else if (n.type === 'Ident') { const t = this.infer(n, scope); if (t && !this.isWhole(t)) this.report(`a size is an integer, and \`${n.name}\` is ${this.say(t)}`, n.loc); } };
        if (unit?.size?.type) sizes(unit.size);
        this.bind(x, !unit || unit.name === 'Bytes' ? own : isFloatUnit(unit) ? FLOAT : this.numbers.has(unit.name) ? T(unit.name) : INT, scope);
      });
      if (p.rest) this.bind(p.rest, BYTES, scope);
      return;
    }
    if (p.type === 'PWhole') {
      this.bind(p.pattern, type, scope);
      const isKnown = this.same?.has(p.name);
      this.introduce(p.name, type, scope, p.nameLoc ?? p.loc);
      const whole = this.same?.get(p.name) ?? scope.vars.get(p.name);
      const variant = p.pattern.type === 'PCtor' && this.ctors.has(p.pattern.name) ? p.pattern.name : null;
      // `Online(sent:, ..) as o`: from here on, `o.sent` is known to be there.
      if (whole) whole.variant = isKnown && whole.variant !== variant ? null : variant;
      return;
    }
    if (p.type === 'POr') {
      const [first, ...others] = p.items, around = this.same;
      this.bind(first, type, scope);
      this.same = new Map([...(around ?? []), ...patternNames(first).flatMap((n) => { const v = around?.get(n) ?? scope.vars.get(n); return v ? [[n, v]] : []; })]);
      for (const other of others) this.bind(other, type, scope);
      this.same = around;
      return;
    }
    if (p.type === 'PBind') this.introduce(p.name, type, scope, p.loc);
    if (p.type === 'PLiteral' && type && p.value !== null) {
      const own = this.infer({ type: { string: 'Str', boolean: 'Bool' }[typeof p.value] ?? ({ char: 'Char', bytes: 'Bytes' }[p.value.k] ?? 'Num'), value: p.value }, scope);
      if (!this.compatible(bare(type), own)) this.report(`this is ${this.say(type)}, which is never ${this.say(own)}`, p.loc);
    }
    const known = bare(type);
    if (p.type === 'PTuple') {
      if (known && known.name !== 'Tuple') this.report(`this is ${this.say(known)}, which is never a tuple`, p.loc);
      else if (known?.args?.length && known.args.length !== p.items.length) this.report(`this holds ${known.args.length} values, not ${p.items.length}`, p.loc);
      p.items.forEach((x, i) => this.bind(x, known?.args?.[i] ?? null, scope));
    }
    if (p.type === 'PList') {
      const list = known?.name === 'List' ? known : null;
      if (known && !list) this.report(`this is ${this.say(known)}, which is never a list`, p.loc);
      p.items.forEach((x) => this.bind(x, list?.args?.[0] ?? null, scope));
      if (p.rest) this.bind(p.rest, list, scope);
    }
    if (p.type !== 'PCtor') return;
    // Now the type is known, and with it which of the shapes with this name is meant.
    const meant = known && p.among?.find((x) => this.ctors.get(x.name)?.type === known.name || this.hasShape(known.name, x.name));
    if (meant) Object.assign(p, meant, { among: undefined });
    if (known && MADE_OF[p.name] && !this.ctors.has(p.name) && known.name !== MADE_OF[p.name] && !type.nullable) this.report(`this is ${this.say(known)}, which is never ${p.name}`, p.loc);
    const inner = { Some: [type?.args?.[0]], Ok: [type?.args?.[0]], Err: [type?.args?.[1]], ...(!this.ctors.has('Down') && { Down: [this.anyAddress(), STRING] }) }[p.name] ?? this.fieldsOf(p, type);
    if (p.name === 'Ok' && !p.args.length && saysVoid(this.cfg) && inner[0] && inner[0].name !== 'Unit') this.report(`this Ok carries ${this.say(inner[0])}: write \`Ok(_)\` if it does not matter`, p.loc);
    p.args.forEach((a, i) => this.bind(a, inner[i] ?? null, scope));
  }

  /** What a constructor holds, with the type parameters of the value it is compared with. */
  fieldsOf(p, type) {
    const ctor = this.ctors.get(p.name);
    if (!ctor) { if (type && this.types.has(type.name)) this.report(`${type.name} has no variant \`${p.name}\``, p.loc); return []; }
    if (type && type.name !== ctor.type && !this.hasShape(type.name, p.name) && this.types.get(type.name)?.kind === 'adt') this.report(`${p.name} belongs to ${ctor.type}, not to ${type.name}`, p.loc);
    else if (type && !this.generics.has(type.name) && !this.compatible(bare(type), T(ctor.type)) && !this.compatible(T(ctor.type), bare(type))) this.report(`this is ${this.say(bare(type))}, which is never ${p.name}`, p.loc);
    if (p.args.length && p.args.length !== ctor.fields.length) this.report(`${p.name} holds ${ctor.fields.length} value${ctor.fields.length === 1 ? '' : 's'}, not ${p.args.length}`, p.loc);
    const vars = new Map((ctor.params ?? []).map((x, i) => [x.name, type?.args?.[i] ?? null]));
    return ctor.fields.map((f) => fill(f.ann, vars));
  }
}
