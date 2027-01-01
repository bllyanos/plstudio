import { isFloatUnit } from './nodes.js';
import { endsWithState, repliesAnytime, callsRegistries, concatSign, hasChars, joinAddress, marksFields, mutableKeyword, nullLiteral, setsNextState, sizedTypes, splitAddress } from './lexer.js';
import { sayActor, LOOP_ITEM, applies, checksMessages, hasServices, hasTraits, runsStart, saysVoid } from './schema.js';
import { canonicalName, convertName } from './naming.js';
import { PLError, foreignWordHint } from './errors.js';
import { BUILTINS, ProgramEnd, asFunction, builtin, inModules, onlyFunctions } from './builtins.js';
import { failingStep } from './ast.js';
import { Bytes, Char, Decimal, Float, INFINITY, NONE, Sized, characters, compareDecimals, decimalMath, deepCopy, dict, equal, errorValue, float, format, isInt, isNumeric, isWhole, keyOf, nothingWrong, plainNumber, shortName, sizeLimits, smallest, struct, toDecimal, tuple, typeName, variant } from './values.js';
import { callC } from './c.js';
import { C_LIBRARY, FILES } from './library.js';
import { eachWay, versionsOf } from './patterns.js';
import { printPattern } from './printer.js';
import { hiddenField } from './shapes.js';
import { readJson } from './formats.js';
import { nativeFor } from './library/index.js';
import { layoutOf, pageOf } from './html.js';
import { fieldAlone } from './library/data.js';

const MAX_STEPS = 3_000_000;
const MAX_SIZE = 20_000_000; // items or letters in one value
const MAX_DEPTH = 400;
const MAX_LINES = 500;
/** How much one task may do before another gets a turn. */
const SLICE = 2000;
/** Programs that keep setting timers after main is done run this long, in virtual milliseconds. */
const MAX_OVERTIME = 60_000;
const CALL_LIMIT = 5000;
const WORK = 'a task';
const MAILBOX_SIZE = 16;
const MAX_RESTARTS = 3;
const BUILT_IN_VALUES = new Set(['Some', 'None', 'Ok', 'Err', 'Error']);
const DEFAULT_LIMIT = { count: 3, per: 5000 };

/** Control flow that unwinds the JS stack. Plain objects, so throwing them is cheap. */
class Signal { constructor(kind, value, loc) { this.kind = kind; this.value = value; this.loc = loc; } }
/** Where the versions of a function find their arguments. No program can write this name. */
const slot = (_, i) => `#${i}`;
const either = (counts) => [...counts].sort((a, b) => a - b).join(', ').replace(/, (\d+)$/, ' or $1');
class LimitError extends PLError {}
/** A call that is the last thing a function does. The function is over before it starts, so it takes no more room. */
class Tail { constructor(f, args, loc) { this.f = f; this.args = args; this.loc = loc; } }
/** Every call in a body that is the last thing it does. */
function lastCalls(x, out) {
  if (Array.isArray(x)) lastCalls(x.at(-1), out);
  else if (x?.type === 'Call') out.add(x);
  else if (x?.type === 'Block') lastCalls(x.body, out);
  else if (x?.type === 'If') { lastCalls(x.then, out); lastCalls(x.else, out); } else if (x?.type === 'Match' || x?.type === 'Versions') for (const a of x.arms) lastCalls(a.body, out);
}
/** A call to an actor that nobody will answer. */
class NoAnswer extends PLError {}

class Env {
  constructor(parent, isFunction = false) { this.vars = new Map(); this.parent = parent; this.isFunction = isFunction; }
  find(name) { for (let e = this; e; e = e.parent) { const b = e.vars.get(name); if (b) return b; } return null; }
  /** Like find, but an assignment never reaches out of the current function. */
  findLocal(name) { for (let e = this; e; e = e.parent) { const b = e.vars.get(name); if (b) return b; if (e.isFunction) return null; } return null; }
  declare(name, value, mutable) { if (name !== '_') this.vars.set(name, { value, mutable }); }
}

/**
 * Runs a linked program, or one of its tests. Every evaluation step is a generator so tasks, futures,
 * channels and actors can pause; a deterministic scheduler with a virtual clock
 * decides who continues.
 */
export function execute(program, cfg, test = null, maxSteps = MAX_STEPS) {
  const rt = new Interpreter(cfg);
  rt.maxSteps = maxSteps;
  rt.program = program;
  let error = null;
  try {
    rt.isTest = test !== null;
    rt.run(test ? program.library : program.body, test);
  } catch (e) {
    if (e instanceof PLError) error = e;
    else if (e instanceof ProgramEnd) rt.exitCode = e.code;
    else if (e instanceof RangeError) error = new PLError('stack overflow: the recursion is too deep', rt.lastLoc);
    else throw e;
  }
  return { output: rt.output, error, steps: rt.steps, clock: rt.clock, freed: rt.freed, asleep: rt.asleep, exitCode: rt.exitCode };
}

class Interpreter {
  constructor(cfg) {
    this.cfg = cfg;
    this.nil = nullLiteral(cfg);
    this.output = [];
    this.steps = 0;
    this.depth = 0;
    this.clock = 0;
    this.began = Date.now(); // the clock of the world, for programs that ask
    this.disk = new Map(Object.entries(FILES)); // each run has its own
    this.exitCode = 0;
    this.half = false; // whether the last line of output has not ended
    this.asleep = false; // main waits forever, and nothing else is left to do
    this.freed = 0;
    this.timers = [];
    this.tasks = [];
    this.types = new Map();
    this.traits = new Set();
    this.endless = hasServices(cfg) && cfg.returnStyle === 'implicit'; // functions of the library go round by calling themselves
    this.last = new Set(); // the calls that are the last thing a function does
    this.impls = new Map(); // the functions of traits, by trait, name and type
    this.within = new Map(); // the types that have another type as one of their shapes
    this.decls = new Map(); // every declared type, with everything that was said about it
    this.methods = new Map();
    this.ways = new WeakMap(); // the patterns of every branch, without any `or`
    this.globals = new Env(null, true);
    this.names = new Map(); // actors by registered name or address
    this.registries = new Set();
    this.across = new Set(); // those with the names of all nodes
    this.holds = new Map(); // what each of them is for
    this.lastLoc = null;
    this.slice = 0;
    this.files = [];
    this.constants = new Map(); // results of code that ran while compiling
    this.compiling = false;
    this.preempts = applies('scheduling', cfg) && cfg.scheduling !== 'cooperate';
    this.copies = applies('sharing', cfg) && cfg.sharing === 'copy' && cfg.mutability !== 'pure_immutable';
    this.moves = movesData(cfg);
    this.copiesValues = cfg.copying === 'copy' && applies('copying', cfg);
    this.byField = marksFields(cfg);
    this.sizes = new Set(sizedTypes(cfg));
    /** When two values count as equal. */
    this.how = { strict: cfg.numberMix === 'explicit', identity: cfg.equality === 'identity' && applies('equality', cfg) };
    this.reuse = applies('rebinding', cfg) ? cfg.rebinding : 'shadow';
  }

  /** The body of a test. There is nobody to give an error to, so `?` fails the test with it. */
  *tested(body) {
    try { return yield* this.scoped(body, this.globals); } catch (e) {
      if (!(e instanceof Signal && e.failed)) throw e;
      throw new PLError(e.value.name === 'None' ? 'this was None' : `this failed: ${format(e.value.args[0], this.nil)}`, e.loc);
    }
  }

  // ---- scheduling
  run(body, test) {
    this.hoist(body);
    this.precompute(body);
    const self = this;
    let overtime = null, idle = null; // since when nothing but the library waits for a time
    this.startMain = (node) => Object.assign(this.spawn(() => self.framed(self.globals, function* () {
      if (!node) yield* self.block(body, self.globals);
      if (test) {
        const pending = yield* self.tested(test.body);
        if (pending?.k === 'future') yield* self.await(pending, test.loc);
        return;
      }
      if (self.cfg.entryPoint === 'top') return;
      const entry = self.globals.find('main') ?? self.globals.find('Main');
      if (entry?.value.k !== 'fn') throw new PLError('there is no `main` function to start with', null);
      let result = yield* self.call(entry.value, [], null);
      if (result?.k === 'future') result = yield* self.await(result, null);
      if (result?.k === 'variant' && result.name === 'Err') {
        self.exitCode = 1;
        throw new PLError(format(result.args[0], self.nil), null);
      }
    }), 'main'), { node });
    const main = this.main = this.startMain();
    for (;;) {
      let progressed = false;
      for (const task of [...this.tasks]) {
        if (task.done || (task.ready && !task.ready())) continue;
        progressed = true;
        this.resume(task);
        if (main.done && this.cfg.programEnd === 'exit') return;
      }
      if (progressed) continue;
      if (main.done) overtime ??= this.clock;
      if (this.timers.some((t) => !t.quiet)) idle = null; else if (this.timers.length) idle ??= this.clock;
      const isOver = idle !== null && (main.asleep || this.clock > idle + MAX_OVERTIME);
      if (this.timers.length && !isOver) {
        this.timers.sort((a, b) => a.at - b.at);
        const next = this.timers.shift();
        this.clock = next.at;
        if (main.done && this.clock > overtime + MAX_OVERTIME) return;
        next.future.done = true;
      } else if (main.done) return;
      else if (main.asleep) { this.asleep = true; return; }
      else throw new PLError('deadlock: every task is waiting and nothing can wake them', main.waitLoc);
    }
  }

  resume(task) {
    this.current = task;
    this.slice = 0;
    this.depth = task.depth;
    task.ready = null;
    let step;
    try {
      step = task.gen.next();
    } catch (e) {
      if (e instanceof ProgramEnd) throw e;
      const isStop = task.ref && e instanceof Signal && e.kind === 'stop';
      if (isStop && e.value) task.lastWord = e.value;
      this.end(task, isStop ? null : e);
      return;
    }
    task.depth = this.depth;
    if (step.done) this.end(task, null, step.value);
    else task.ready = step.value;
  }

  /** A task is over: it finished, it failed, or a link took it down. */
  end(task, error, value) {
    if (task.done) return;
    if (error && !(error instanceof Signal || error instanceof PLError || error instanceof RangeError)) throw error; // a bug in this file
    if (task.worksFor && error && !(error instanceof LimitError) && this.cfg.onCrash !== 'escalate') {
      const { message } = this.uncaught(error);
      this.print(`[${task.name} crashed: ${message}. Stopped]`);
      return this.retire(task, message);
    }
    if (task.future && task.name === WORK && error) {
      if (error instanceof LimitError || this.cfg.onCrash === 'escalate') { this.retire(task, ''); throw this.uncaught(error); }
      error = this.uncaught(error);
      this.print(`[${WORK} crashed: ${error.message}. Stopped]`);
    }
    if (task.future) { this.retire(task, ''); Object.assign(task.future, { done: true, value, error }); this.announce(task); return; }
    const failure = error && this.uncaught(error);
    this.retire(task, failure ? failure.message : task.lastWord ?? 'normal');
    if (failure && (!task.ref || error instanceof LimitError || this.cfg.onCrash === 'escalate')) throw failure;
    const children = task.ref ? this.retireChildren(task.ref) : [];
    const others = task.ref ? this.recover(task.ref, failure) : [];
    // Whoever restarts has done so by now, so the news arrives when the new actor can be reached.
    for (const over of [...children, task, ...others]) this.announce(over);
  }

  retire(task, reason) {
    task.done = true;
    task.reason = reason;
    this.tasks.splice(this.tasks.indexOf(task), 1);
    this.unwind(task);
    for (const f of task.ends ?? []) f();
    if (task.item?.receipt) this.rouse(task.item.receipt);
    // Nobody is left to wait for these. After main, `programEnd` decides.
    if (task !== this.main) for (const other of [...this.tasks]) if (other.starter === task) this.retire(other, 'shutdown');
    for (const f of this.files) if (f.owner === task && !f.closed) { f.closed = true; this.print(`[${f.path} was left open]`); }
  }

  /** A task that is ended from outside still does what it put off with `defer`. */
  unwind(task) {
    const { current, depth } = this;
    this.current = task;
    try {
      for (let step = task.gen.return(); !step.done; step = task.gen.next()) {
        if (!step.value || step.value()) continue;
        this.spawn(() => this.finish(task.gen, step.value), task.name); // it waits for somebody, so others have to go on meanwhile
        break;
      }
    } catch (e) {
      if (!(e instanceof PLError || e instanceof Signal)) throw e;
    }
    Object.assign(this, { current, depth });
  }

  *finish(gen, ready) {
    try {
      yield ready;
      for (let step = gen.next(); !step.done; step = gen.next()) yield step.value;
    } catch (e) {
      if (!(e instanceof PLError || e instanceof Signal)) throw e;
    }
  }

  /** Children never outlive their supervisor. They go in reverse order, as they may rely on earlier ones. */
  retireChildren(ref, which = ref.children ?? []) {
    return [...which].reverse().flatMap(({ ref: child }) => {
      const { task } = child;
      if (task.done) return [];
      this.retire(task, 'shutdown');
      return [...this.retireChildren(child), task];
    });
  }

  /** Monitors hear how a task ended. Links end with it, unless it ended normally. */
  announce(task) {
    for (const { watcher, who, loc } of task.watchers) if (!watcher.done) watcher.mailbox.push({ value: variant('Down', who, task.reason), asked: null, loc });
    if (task.reason === 'normal' || !task.reason) return;
    for (const [other, loc] of task.links) this.end(other, new PLError(`its link ${task.name} ${task.reason === 'shutdown' ? 'was shut down' : `crashed: ${task.reason}`}`, loc));
  }

  /** One life of an actor is over. Decides who starts again, and says so in the output. Gives who else had to end for that. */
  recover(ref, failure) {
    const { parent } = ref;
    const say = (what) => this.print(`[${ref.name} ${failure ? `crashed: ${failure.message}` : 'stopped'}. ${what}]`);
    if (this.cfg.onCrash === 'restart' && failure) {
      if (ref.restarts >= MAX_RESTARTS) { say('Too many restarts, stopped'); return []; }
      ref.restarts++;
      say('Restarted');
      this.startActor(ref);
      return [];
    }
    const child = parent?.children.find((c) => c.ref === ref);
    if (!child || parent.task.done || child.restart === 'temporary' || (child.restart === 'transient' && !failure)) {
      if (child?.dynamic) parent.children.splice(parent.children.indexOf(child), 1);
      if (failure) say('Stopped');
      return [];
    }

    const { strategy, limit } = parent.actor.node;
    const { count, per } = limit ?? DEFAULT_LIMIT;
    parent.recent = parent.recent.filter((at) => this.clock - at < per);
    if (parent.recent.length >= count) {
      say(`${parent.name} gives up`);
      this.end(parent.task, new PLError(`its actors ended more than ${count} times in ${per} ms`, failure?.loc ?? ref.loc));
      return [];
    }
    parent.recent.push(this.clock);
    const position = parent.children.indexOf(child);
    const others = parent.children.filter((c, i) => c !== child && !c.ref.task.done && (strategy === 'all' || (strategy === 'rest' && i > position)));
    const over = this.retireChildren(parent, others);
    const again = parent.children.filter((c) => c === child || (others.includes(c) && c.restart !== 'temporary'));
    say(`${parent.name} restarted ${again.length === 1 ? 'it' : again.map((c) => c.ref.name).join(', ')}`);
    for (const c of again) this.startActor(c.ref);
    return over;
  }

  uncaught(e) {
    if (!(e instanceof Signal)) return e;
    if (e.kind === 'stop') return new PLError('`stop` ends an actor, and this code does not run in one', e.loc);
    if (e.kind === 'throw') return new PLError(`uncaught error: ${format(e.value, this.nil)}`, e.loc);
    if (e.kind === 'return') return new PLError(`${format(e.value, this.nil, true)} was returned outside a function`, e.loc);
    return new PLError(e.label ? `no loop around this is labeled \`${e.label}\`` : `\`${e.kind}\` outside a loop`, e.loc);
  }

  spawn(makeGen, name, future = null) {
    const task = { k: 'task', name: name || 'a task', gen: makeGen(), ready: null, done: false, reason: '', mailbox: [], watchers: [], links: new Map(), future, depth: 0, waitLoc: null, node: this.current?.node };
    this.tasks.push(task);
    return task;
  }

  /** Work for the running task, which can wait for what comes out. */
  startWork(f, args, loc) {
    if (this.compiling) throw new PLError('code that runs at compile time cannot start tasks', loc);
    const rt = this;
    const future = { k: 'future', done: false, value: undefined, error: null };
    const task = this.spawn(function* () { return yield* rt.call(f, args, loc); }, WORK, future);
    task.starter = this.current;
    return { k: 'work', starter: this.current, future, taken: false };
  }

  /** What came out of a task, or why nothing did. */
  *waitForWork(work, ms, loc) {
    if (work?.k !== 'work') throw new PLError(`only tasks can be waited for, not ${typeName(work)}`, loc);
    if (work.starter !== this.current || work.taken) return { error: 'only the actor that started a task can wait for it, and once' };
    const { future } = work;
    const limit = ms === INFINITY ? Infinity : ms === undefined ? (this.cfg.askTimeout === 'limit' ? CALL_LIMIT : Infinity) : Number(plainNumber(ms));
    const due = future.done || limit === Infinity ? null : this.timer(limit);
    yield* this.wait(() => future.done || due?.done, loc);
    this.cancel(due);
    if (!future.done) return { error: `the task is not done after ${limit} ms` };
    work.taken = true;
    return future.error ? { error: `${WORK} crashed: ${future.error.message}` } : { value: this.copies ? deepCopy(future.value) : future.value };
  }

  *wait(ready, loc) {
    if (this.compiling) throw new PLError('code that runs at compile time cannot wait', loc);
    while (!ready()) { this.current.waitLoc = loc; yield ready; }
  }

  /** Never comes back. What else is running goes on, and when nothing is left to happen the simulator stops. */
  *sleepForever(loc) {
    this.current.asleep = true;
    yield* this.wait(() => false, loc);
  }

  /** One that is `quiet` belongs to the library, and does not keep a program going that waits for nothing else. */
  timer(ms, value, quiet = false) {
    const future = { k: 'future', done: false, value, error: null };
    if (ms === Infinity) return Object.assign(future, { endless: true });
    this.timers.push({ at: this.clock + Math.max(0, ms), future, quiet });
    return future;
  }

  cancel(future) { if (future) this.timers = this.timers.filter((t) => t.future !== future); }

  *milliseconds(node, env) {
    const ms = yield* this.ev(node, env);
    if (ms === INFINITY) return Infinity;
    if (!isNumeric(ms)) throw new PLError(`a time is an integer, in milliseconds, not ${typeName(ms)}`, node.loc);
    return Number(plainNumber(ms));
  }

  *await(future, loc) {
    if (future?.k !== 'future') throw new PLError(`only futures can be awaited, not ${typeName(future)}`, loc);
    if (future.endless) yield* this.sleepForever(loc);
    yield* this.wait(() => future.done, loc);
    if (future.error) throw future.error;
    return future.value;
  }

  // ---- services used by builtins
  print(text) {
    if (this.compiling) throw new PLError('code that runs at compile time cannot print', this.lastLoc);
    this.write(`${text}\n`);
    if (this.output.length > MAX_LINES) throw new LimitError(`stopped after ${MAX_LINES} lines of output`, this.lastLoc);
  }

  /** Adds to the output, which is kept in lines. */
  write(text) {
    if (this.compiling) throw new PLError('code that runs at compile time cannot print', this.lastLoc);
    text.split('\n').forEach((part, i) => {
      if (i > 0 && !this.half) this.output.push('');
      if (i > 0) this.half = false;
      if (!part) return;
      if (this.half) this.output[this.output.length - 1] += part; else this.output.push(this.nodes && this.current?.node ? `${this.current.node.name} | ${part}` : part);
      this.half = true;
    });
  }

  bool(v, loc) {
    if (typeof v !== 'boolean') throw new PLError(`expected Bool, found ${typeName(v)}`, loc);
    return v;
  }

  /** Exact arithmetic on whole numbers, in 64 bits unless the language has no limit. */
  whole(op, a, b, loc) {
    if ((op === '/' || op === '%') && b == 0) throw new PLError('division by zero', loc); // eslint-disable-line eqeqeq
    if (typeof a === 'number' && typeof b === 'number') {
      const quick = { '+': a + b, '-': a - b, '*': a * b, '/': Math.trunc(a / b), '%': a % b }[op];
      if (Number.isSafeInteger(quick) && !(this.down(a, b) && (op === '/' || op === '%'))) return quick === 0 ? 0 : quick;
    }
    return this.fit(this.exact(op, BigInt(a), BigInt(b)), loc);
  }

  /** Whether the rest of this division is dropped downwards, and not towards zero. */
  down(a, b) { return this.cfg.intRounding === 'down' && a < 0 !== b < 0; }

  exact(op, x, y) {
    if (op === '+') return x + y;
    if (op === '-') return x - y;
    if (op === '*') return x * y;
    const rest = x % y;
    const down = rest && this.down(x, y);
    return op === '/' ? x / y - (down ? 1n : 0n) : down ? rest + y : rest;
  }

  /** A whole number of a fixed size. */
  sized(type, n, loc, arrives = false) {
    const [low, high] = sizeLimits(type);
    const v = BigInt(n);
    if (v >= low && v <= high) return new Sized(type, smallest(v));
    if (arrives || this.cfg.intOverflow !== 'wrap') throw new PLError(`${v} does not fit in ${type === 'I8' || type === 'U8' ? 'a' : 'an'} ${type}, which goes from ${low} to ${high}`, loc);
    const bits = Number(type.slice(1));
    return new Sized(type, smallest(type[0] === 'U' ? BigInt.asUintN(bits, v) : BigInt.asIntN(bits, v)));
  }

  /** A number that arrives where a type is written down takes that type. */
  asWritten(type, v, loc) {
    if (!type || v === null || v === undefined) return v;
    if (isInt(v)) return type.name === 'Float' ? float(Number(v)) : type.name === 'Decimal' ? toDecimal(v) : this.sizes.has(type.name) ? this.sized(type.name, v, loc, true) : v;
    if (typeof v !== 'object' || !type.args?.length || !this.adjusts(type)) return v;
    const each = (types, list) => { const out = list.map((x, i) => this.asWritten(types[Math.min(i, types.length - 1)], x, loc)); return out.some((x, i) => x !== list[i]) ? out : list; };
    if (Array.isArray(v)) return each(type.args, v);
    if (v.k === 'tuple') { const items = each(type.args, v.items); return items === v.items ? v : tuple(items); }
    if (v.k === 'variant') { const args = each([type.args[v.name === 'Err' ? 1 : 0]], v.args); return args === v.args ? v : variant(v.name, ...args); }
    if (v.k === 'map') { const pairs = [...v.entries.values()]; const out = pairs.map((p) => each(type.args, p)); return out.some((p, i) => p !== pairs[i]) ? dict(out, this.how) : v; }
    return v;
  }

  /** Whether a type has a number in it that is more than an Int. */
  adjusts(type) { return Boolean(type) && (type.name === 'Float' || type.name === 'Decimal' || this.sizes.has(type.name) || (type.args ?? []).some((a) => this.adjusts(a))); }

  /** A number written in the source fits any type of number: in `x * 2`, the 2 is whatever x is. */
  adapted(node, v, other, loc) {
    if (!isInt(v) || isInt(other) || !(node.type === 'Num' || (node.type === 'Unary' && node.value.type === 'Num'))) return v;
    return other instanceof Float ? float(Number(v)) : other instanceof Decimal ? toDecimal(v) : other instanceof Sized ? this.sized(other.type, v, loc, true) : v;
  }

  /** The name of a function of the library, spelled like everything else. */
  spelled(name) { return convertName(name, this.cfg.naming); }

  /** Why two numbers do not go together, or null if they do. */
  mixes(a, b) {
    const [s, t] = [typeName(a), typeName(b)];
    if (s === t || (!this.how.strict && ((isInt(a) && !(b instanceof Sized)) || (isInt(b) && !(a instanceof Sized))) && !(a instanceof Float && b instanceof Decimal))) return null;
    return `${s} and ${t} do not mix by themselves. Convert one of them, as in ${conversion(s, t, (n) => this.spelled(n))}`;
  }

  fit(n, loc) {
    if (typeof n !== 'bigint') return n;
    const wrapped = BigInt.asIntN(64, n);
    if (wrapped !== n && this.cfg.intOverflow === 'checked') throw new PLError(`${n} does not fit in an Int, which has 64 bits`, loc);
    const result = this.cfg.intOverflow === 'big' ? n : wrapped;
    return result >= Number.MIN_SAFE_INTEGER && result <= Number.MAX_SAFE_INTEGER ? Number(result) : result;
  }

  arithmetic(op, a, b, loc) {
    const numbers = [a, b].every((v) => isNumeric(v) || v instanceof Decimal);
    if (numbers && op !== '<>') {
      const problem = this.mixes(a, b);
      if (problem) throw new PLError(problem, loc);
      if (a instanceof Decimal || b instanceof Decimal) {
        const [x, y] = [toDecimal(a), toDecimal(b)];
        if ((op === '/' || op === '%') && y.n === 0n) throw new PLError('division by zero', loc);
        return decimalMath(op, x, y, this.cfg.intRounding === 'down');
      }
      if (isWhole(a) && isWhole(b) && !(op === '/' && this.cfg.division === 'float')) {
        if (isInt(a)) return this.whole(op, a, b, loc);
        if ((op === '/' || op === '%') && Number(b.v) === 0) throw new PLError('division by zero', loc);
        return this.sized(a.type, this.exact(op, BigInt(a.v), BigInt(b.v)), loc);
      }
      const [x, y] = [Number(plainNumber(a)), Number(plainNumber(b))];
      if ((op === '/' || op === '%') && y === 0 && (this.cfg.floatZero === 'crash' || isWhole(b))) throw new PLError('division by zero', loc);
      const rest = x % y;
      return float({ '+': x + y, '-': x - y, '*': x * y, '/': x / y, '%': rest && this.down(x, y) ? rest + y : rest }[op]);
    }
    const sign = concatSign(this.cfg);
    if (op === (sign === '+' ? '+' : '<>')) {
      this.costs((a?.length ?? a?.data?.length ?? 0) + (b?.length ?? b?.data?.length ?? 0));
      if (typeof a === 'string' && typeof b === 'string') return a + b;
      if (Array.isArray(a) && Array.isArray(b)) return [...a, ...b];
      if (a instanceof Bytes && b instanceof Bytes) return new Bytes([...a.data, ...b.data]);
    }
    throw new PLError(`cannot apply \`${op === '<>' ? sign : op}\` to ${typeName(a)} and ${typeName(b)}${joinHint(op, typeName(a), typeName(b), this.cfg)}`, loc);
  }

  compare(a, b, loc) {
    const by = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
    if ([a, b].every((v) => isNumeric(v) || v instanceof Decimal)) {
      const problem = this.mixes(a, b);
      if (problem) throw new PLError(problem, loc);
      if (a instanceof Decimal || b instanceof Decimal) return compareDecimals(toDecimal(a), toDecimal(b));
      const [x, y] = [plainNumber(a), plainNumber(b)];
      return Number.isNaN(x) || Number.isNaN(y) ? NaN : by(x, y);
    }
    if (typeof a === 'string' && typeof b === 'string') return by(a, b);
    if (a instanceof Char && b instanceof Char) return by(a.v.codePointAt(0), b.v.codePointAt(0));
    if (this.cfg.ordering === 'tuples' && a?.k === 'tuple' && b?.k === 'tuple' && a.items.length === b.items.length) {
      for (const [i, x] of a.items.entries()) { const order = this.compare(x, b.items[i], loc); if (order !== 0) return order; }
      return 0;
    }
    if (this.cfg.ordering === 'fields') {
      const all = (xs, ys) => { for (let i = 0; i < Math.min(xs.length, ys.length); i++) { const order = this.compare(xs[i], ys[i], loc); if (order !== 0) return order; } return by(xs.length, ys.length); };
      if (Array.isArray(a) && Array.isArray(b)) return all(a, b);
      if (a?.k === 'tuple' && b?.k === 'tuple' && a.items.length === b.items.length) return all(a.items, b.items);
      if (a?.k === 'struct' && b?.k === 'struct' && a.type === b.type && this.decls.has(a.type)) {
        const place = (v) => (v.ctor ? this.decls.get(v.type).variants.findIndex((x) => x.name === v.ctor) : 0);
        return by(place(a), place(b)) || all([...a.fields.values()], [...b.fields.values()]);
      }
    }
    throw new PLError(`cannot compare ${typeName(a)} with ${typeName(b)}`, loc);
  }

  /** The characters of a text, in the type this language has for them. */
  characters(text) { const parts = characters(text, this.cfg); return this.cfg.textUnit === 'byte' ? this.octets(parts) : hasChars(this.cfg) ? parts.map((c) => new Char(c)) : parts; }

  /** Bytes as numbers, in the type that fits them. */
  octets(data) { return this.sizes.has('U8') ? [...data].map((n) => new Sized('U8', n)) : [...data]; }

  /** Everything a loop finds in a value. */
  items(v, loc) {
    if (Array.isArray(v)) return v;
    if (v?.k === 'set') return [...v.entries.values()];
    if (v instanceof Bytes && this.cfg.textAccess === 'direct') return this.octets(v.data);
    if (typeof v === 'string' && this.cfg.textAccess === 'direct') return this.characters(v);
    throw new PLError(typeof v === 'string' ? noAccess(this.cfg) : v instanceof Bytes ? noBytes(this.cfg) : `cannot loop over ${typeName(v)}`, loc);
  }

  /** The items of one list, which are all Float if one of them is and the compiler knows it. */
  evened(items, loc) {
    if (this.cfg.typing !== 'static') return items;
    const other = items.find((x) => x instanceof Float || x instanceof Decimal || x instanceof Sized);
    return other === undefined ? items : items.map((x) => this.likewise(other, x, loc));
  }

  /** A value for another variable: the same one, or a copy where every variable has its own. */
  own(v) { return this.copiesValues ? deepCopy(v) : v; }

  /** A value that may be missing, the way this language says so. */
  optional(found, value) {
    if (this.cfg.nullSafety === 'option') return found ? variant('Some', value) : NONE;
    return found ? value : null;
  }

  /** The outcome of something that can fail, the way this language reports it. */
  outcome(problem, value, loc) {
    switch (this.cfg.errors) {
      case 'result': return problem ? variant('Err', problem) : value === undefined && saysVoid(this.cfg) ? nothingWrong() : variant('Ok', value);
      case 'multi_return': return tuple([this.optional(!problem, value), this.optional(Boolean(problem), errorValue(problem))]);
      default: if (problem) throw new Signal('throw', errorValue(problem), loc); return value;
    }
  }

  // ---- files
  open(path, content, loc) {
    if (this.compiling) throw new PLError('code that runs at compile time cannot open files', loc);
    const file = { k: 'file', name: path, path, content, closed: false, owner: this.current };
    this.files.push(file);
    return file;
  }

  close(file, loc) {
    if (file?.k !== 'file') throw new PLError(`only files can be closed, not ${typeName(file)}`, loc);
    if (file.closed) throw new PLError(`${file.path} is already closed`, loc);
    file.closed = true;
    this.print(`[${file.path} closed]`);
  }

  // ---- functions and what happens when they end
  /** Runs a body. Whatever it put off, or opened where files close by themselves, happens however it ends. */
  *framed(env, work) {
    const frame = { later: [], opened: [] };
    env.frame = frame;
    let result, ends = false;
    try {
      result = yield* work();
      return result;
    } catch (e) {
      if (e instanceof Signal && e.kind === 'return') result = e.value;
      ends = e instanceof ProgramEnd;
      throw e;
    } finally {
      while (frame.later.length && !ends) { const { node, env: at } = frame.later.pop(); yield* this.ev(node, at); }
      for (const file of frame.opened.reverse()) if (!file.closed && !holds(result, file)) this.close(file, null);
    }
  }

  frameOf(env) { for (let e = env; e; e = e.parent) if (e.frame) return e.frame; return null; }

  /** Runs everything marked `comptime`, before the program starts. */
  precompute(value) {
    if (this.cfg.metaprogramming !== 'comptime') return;
    if (Array.isArray(value)) { value.forEach((v) => this.precompute(v)); return; }
    if (!value || typeof value !== 'object' || value.k) return;
    if (value.type === 'Comptime') {
      this.compiling = true;
      try { this.constants.set(value, this.ev(value.value, this.globals).next().value); } catch (e) {
        if (e instanceof PLError) e.phase = 'check';
        throw e;
      }
      this.compiling = false;
      return;
    }
    for (const [key, v] of Object.entries(value)) if (key !== 'loc') this.precompute(v);
  }

  // ---- the library that is written in the language
  /** A page is put together from its parts. What stands in it is text, unless it is a piece of a page itself. */
  *html({ parts, loc }, env) {
    const own = this.ofLibrary('html', 'Html'), layout = layoutOf(parts), values = [];
    const isHtml = (v) => v?.k === 'struct' && v.type === own.name;
    const inner = (v) => [...v.fields.values()][0];
    for (const [i, part] of parts.entries()) {
      const { text, at, isIn } = layout.places[i];
      const v = text === undefined ? yield* this.ev(part, env) : null;
      const some = v?.k === 'variant' && v.name === 'Some' ? v.args[0] : null, isNone = v?.k === 'variant' && v.name === 'None';
      if (at === 'text' && (isHtml(v) || isHtml(some) || isNone || Array.isArray(v))) values.push({ html: [some ?? v].flat().map((x) => (isHtml(x) ? inner(x) : '')).join('') });
      else if (isIn && (some !== null || isNone)) values.push({ is: !isNone, text: isNone ? null : format(some, this.nil) });
      else values.push(isIn && typeof v === 'boolean' ? { is: v } : { text: format(v, this.nil) });
    }
    return this.construct(own, [{ value: pageOf(layout, values) }], loc);
  }

  /** Something of the library, by the name it has there. A program can have the same name for something else. */
  ofLibrary(module, name, what) {
    const own = `${module}.${name}`;
    if (what === 'name') return this.traits.has(own) ? own : name;
    return (this.globals.find(own) ?? this.globals.find(name)).value;
  }
  /** What `##` says above a declaration, or above one of its fields or shapes. */
  docsOf(decl, name = null) {
    if (decl?.texts) return decl.texts.find((d) => d.name === (name && shortName(name)))?.text ?? '';
    const docs = this.program?.docs ?? [], line = decl?.loc?.line;
    if (!line) return '';
    if (name === null) return docs.find((d) => d.line === line)?.text ?? '';
    const next = Math.min(...this.program.all.map((n) => n.loc?.line).filter((l) => l > line));
    return docs.find((d) => d.line >= line && d.line < next && d.name === shortName(name) && (d.line > line || decl.kind === 'adt'))?.text ?? '';
  }

  // ---- declarations
  hoist(body) {
    // Classes know the ones they extend, wherever those stand.
    for (const node of body) if (node.type === 'TypeDecl') this.decls.set(node.name, node);
    for (const node of this.decls.values()) this.declareType(node);
    for (const node of body) {
      if (node.type === 'Fn' || (node.type === 'ExternDecl' && node.inLibrary)) this.define(node, this.globals);
      else if (node.type === 'AnnotationDecl') this.globals.declare(node.name, { k: 'note', name: node.name }, false);
      else if (node.type === 'ActorDecl' || node.type === 'ServerDecl' || node.type === 'SupervisorDecl') this.globals.declare(node.name, { k: 'actor', name: node.name, node }, false);
      else if (node.type === 'ProtocolDecl') this.globals.declare(node.name, { k: 'protocol', name: node.name, node }, false);
      else if (node.type === 'RegistryDecl') this.declareRegistry(node);
      else if (node.c) this.globals.declare(node.name, { k: 'native', name: node.name, spec: { min: node.params.length, max: node.params.length, fn: (rt, args, loc) => callC(rt, node, args, loc) } }, false);
      else if (node.type === 'ExternDecl') {
        const c = C_LIBRARY[node.symbol ?? node.name];
        if (!c) throw new PLError(externMessage(node.symbol ?? node.name), node.loc);
        this.globals.declare(node.name, { k: 'native', name: node.name, spec: { min: node.params.length, max: node.params.length, fn: (rt, args) => c.fn(...args) } }, false);
      }
      else if (node.type === 'TraitDecl' && hasTraits(this.cfg)) for (const m of (this.traits.add(node.name), node.methods)) this.globals.declare(`${node.name}.${m.name}`, { ...this.closure(m, this.globals), name: `${node.name}.${m.name}`, trait: node.name, of: m.name, decides: m.params.findIndex((p) => p.ann.name === 'Self') }, false);
      else if (node.type === 'ImplDecl' && hasTraits(this.cfg)) for (const m of node.methods) this.impls.set(`${node.trait}.${m.name} ${node.target}`, this.closure(m, this.globals));
      else if (node.type === 'ImplDecl') this.addMethods(node.target, node.methods);
    }
  }

  /** A function. Where versions differ in their number of parameters, one name holds all of them. */
  define(node, env) {
    const f = this.closure(node, env);
    const before = this.cfg.fnClauses === 'clauses' ? env.vars.get(node.name)?.value : null;
    const others = before?.k === 'fn' && before.env === env ? (before.versions ?? [before]).filter((o) => o.params.length !== f.params.length) : [];
    env.declare(node.name, others.length ? { ...f, versions: [...others, f] } : f, false);
  }

  /** The version for this many arguments, counting the ones that can be left out. */
  versionFor(f, count, names, loc) {
    if (!f.versions) return f;
    const found = f.versions.find((v) => count <= v.params.length && names.every((n) => v.params.includes(n)) && (names.length || v.params.every((_, i) => i < count || v.defaults[i])));
    if (!found) throw new PLError(`${f.name} takes ${either(f.versions.map((v) => v.params.length))} arguments, got ${count}`, loc);
    return found;
  }

  /** What `users("user:1")` gives. */
  addressAt(registry, name, loc) {
    if (typeof name !== 'string') throw new PLError(`a name in \`${registry}\` is a String, not ${typeName(name)}`, loc);
    if (!name) throw new PLError(`a name in \`${registry}\` cannot be empty`, loc);
    // Other nodes of a cluster have names of their own, except in registries for all of them.
    return { k: 'address', registry, name, ...(!this.across.has(registry) && { node: this.current?.node }) };
  }

  /** Registries are global: every module sees the same ones. */
  declareRegistry({ name, ann, loc, across }) {
    if (this.registries.has(name)) throw new PLError(`the registry \`${name}\` is declared twice`, loc);
    this.registries.add(name);
    if (across) this.across.add(name);
    this.holds.set(name, ann?.name);
    if (callsRegistries(this.cfg)) this.globals.declare(name, { k: 'native', name, registry: name, spec: { min: 1, max: 1, fn: (rt, [filed], at) => rt.addressAt(name, filed, at) } }, false);
  }

  declareType(node) {
    if (this.types.has(node.name)) return;
    if (node.kind === 'adt') {
      for (const v of node.variants) if (v.of) this.within.set(v.name, [...(this.within.get(v.name) ?? []), node.name]); else this.globals.declare(v.name, { k: 'type', name: node.name, ctor: v.name, fields: v.fields.map((f) => f.name), anns: v.fields.map((f) => f.ann) }, false);
      return;
    }
    if (node.parent) this.declareType(this.decls.get(node.parent));
    const parent = node.parent ? this.types.get(node.parent) : null;
    const type = { k: 'type', name: node.name, ctor: null, parent, fields: node.whole.map((f) => f.name), anns: node.whole.map((f) => f.ann) };
    this.types.set(node.name, type);
    this.globals.declare(node.name, type, false);
    this.addMethods(node.name, node.methods ?? []);
  }

  addMethods(typeName_, methods) {
    if (!this.methods.has(typeName_)) this.methods.set(typeName_, new Map());
    for (const m of methods) this.methods.get(typeName_).set(m.name, this.closure(m, this.globals));
  }

  findMethod(value, name) {
    if (value?.k !== 'struct') return null;
    for (let t = this.types.get(value.type) ?? { name: value.type }; t; t = t.parent) {
      const m = this.methods.get(t.name)?.get(name);
      if (m) return m;
    }
    // A function of `Shape` also works on a Circle that is one of its shapes.
    return (this.within.get(value.type) ?? []).map((type) => this.methods.get(type)?.get(name)).find(Boolean) ?? null;
  }

  closure(node, env) {
    const params = node.params.map((p) => p.name ?? p).filter((p) => p !== 'self');
    if (this.endless && node.body) lastCalls(node.body, this.last);
    const native = node.inLibrary ? nativeFor(node.name, params.length, Boolean(node.body)) : null;
    return { k: 'fn', ...(native && { native }), ...(node.inLibrary && !native && !node.body && { native: () => { throw new LimitError(`the simulator cannot do what \`${node.name}\` does`, this.lastLoc); } }), slots: versionsOf(node) ? params.map(slot) : params, name: node.name ?? 'lambda', params, ret: node.ret, anns: node.params.filter((p) => p.name !== 'self').map((p) => p.ann ?? null), defaults: node.params.filter((p) => p.name !== 'self').map((p) => p.default ?? null), body: node.body, async: Boolean(node.async), env, lambda: node.type === 'Lambda', ...(node.parts && { parts: node.parts }), ...(node.splits && { splits: true }) };
  }

  // ---- calls
  *call(f, args, loc, self, types = null) {
    if (f?.k === 'native') return yield* this.callBuiltin(f.name, f.spec, args, loc);
    if (f?.k === 'type') return this.construct(f, args.map((value) => ({ value })), loc);
    if (f?.k === 'struct' && f.ctor && !f.fields.size && !args.length) return f;
    if (f?.k !== 'fn') throw new PLError(`${typeName(f)} is not callable`, loc);
    // Several names where one tuple comes take it apart.
    if (f.splits && args.length === 1 && args[0]?.k === 'tuple') args = args[0].items;
    const { reads, binds } = f;
    f = this.versionFor(f, args.length, [], loc);
    if (args.length < f.params.length && f.defaults[args.length]) args = yield* this.withDefaults(f, args);
    if (args.length !== f.params.length) throw new PLError(`${f.name} takes ${f.params.length} argument${f.params.length === 1 ? '' : 's'}, got ${args.length}`, loc);
    if (f.native) {
      const result = f.native(this, args, loc, reads, binds);
      return this.asWritten(f.ret, typeof result?.next === 'function' ? yield* result : result, loc);
    }
    if (f.trait) return yield* this.call(this.implFor(f, args[f.decides], loc), args, loc);
    const env = new Env(f.env, !f.lambda);
    f.slots.forEach((p, i) => env.declare(p, this.asWritten(f.anns[i], this.own(args[i]), loc), this.cfg.mutability === 'mutable_default'));
    for (const line of f.parts ?? []) yield* this.let(line, env);
    if (binds) env.declare('#types', binds, false);
    if (self !== undefined) { env.declare('self', self, false); env.declare('this', self, false); }
    if (types && !f.async) {
      if (!types.includes(f.ret)) types.push(f.ret);
      return yield* this.inside(f, env, loc);
    }
    if (!f.async) return yield* this.invoke(f, env, loc);
    const future = { k: 'future', done: false, value: undefined, error: null };
    const rt = this;
    this.spawn(function* () { return yield* rt.invoke(f, env, loc); }, f.name, future);
    return future;
  }

  /** The function of a trait for the type of this value. */
  implFor(f, value, loc) {
    const type = typeName(value);
    const found = [type, ...(this.within.get(type) ?? [])].map((name) => this.impls.get(`${f.name} ${name}`)).find(Boolean);
    if (!found) throw new PLError(`there is no \`impl ${f.trait} for ${type}\``, loc);
    return found;
  }

  *withDefaults(f, args) {
    const out = [...args];
    for (let i = 0; i < f.params.length; i++) if (out[i] === undefined && !(i in args) && f.defaults[i]) out[i] = yield* this.ev(f.defaults[i], f.env);
    return out;
  }

  /** Puts named arguments where they belong. */
  *byName(f, args, loc) {
    if (f.k !== 'fn') throw new PLError(`${f.name} takes its arguments by position`, loc);
    if (this.cfg.callStyle !== 'named') throw new PLError(`functions in ${this.cfg.name} take their arguments by position`, loc);
    f = this.versionFor(f, args.length, args.map((a) => a.name).filter(Boolean), loc);
    const out = [];
    args.forEach(({ name, value }, i) => {
      const at = name ? f.params.indexOf(name) : i;
      if (at === -1) throw new PLError(`${f.name} has no parameter \`${name}\``, loc);
      if (at in out) throw new PLError(`\`${f.params[at]}\` is given twice`, loc);
      out[at] = value;
    });
    const full = yield* this.withDefaults(f, out);
    const missing = f.params.find((_, i) => !(i in full));
    if (missing) throw new PLError(`${f.name} needs \`${missing}\``, loc);
    return full;
  }

  *invoke(f, env, loc) {
    let value = yield* this.inside(f, env, loc);
    const types = [f.ret];
    while (value instanceof Tail) value = yield* this.call(value.f, value.args, value.loc ?? loc, undefined, types);
    return types.reduceRight((v, type) => this.asWritten(type, v, loc), value);
  }

  *inside(f, env, loc) {
    if (++this.depth > MAX_DEPTH) throw new LimitError(`stack overflow: more than ${MAX_DEPTH} nested calls`, loc);
    try {
      if (f.lambda && f.body.type !== 'Block') return yield* this.ev(f.body, env);
      const rt = this;
      const body = f.lambda ? f.body.body : f.body;
      return yield* this.framed(env, function* () {
        const last = yield* rt.block(body, env);
        return rt.cfg.returnStyle === 'implicit' ? last : undefined;
      });
    } catch (e) {
      if (e instanceof Signal && e.kind === 'return') return e.value;
      // Nobody can look into the library, so what goes wrong there is shown where it is called.
      if (e instanceof PLError && !e.line && loc) Object.assign(e, { line: loc.line, col: loc.col });
      // A function never ends a loop of the one that called it.
      if (e instanceof Signal && (e.kind === 'break' || e.kind === 'continue')) throw this.uncaught(e);
      throw e;
    } finally {
      this.depth--;
    }
  }

  *callBuiltin(name, spec, args, loc) {
    if (args.length < spec.min || args.length > (spec.max ?? Infinity)) {
      throw new PLError(`${name} takes ${spec.min === spec.max ? spec.min : `at least ${spec.min}`} argument${spec.min === 1 ? '' : 's'}, got ${args.length}`, loc);
    }
    let result = spec.fn(this, args, loc);
    if (typeof result?.next === 'function') result = yield* result;
    if (typeof result === 'string' || Array.isArray(result) || result instanceof Bytes) this.costs(result.length ?? result.data.length);
    return result;
  }

  construct(type, args, loc) {
    const names = type.fields;
    if (args.length !== names.length) throw new PLError(`${type.ctor ?? type.name} has ${names.length} field${names.length === 1 ? '' : 's'}, got ${args.length}`, loc);
    const values = new Map();
    args.forEach((a, i) => {
      const key = a.name ?? names[i];
      if (!names.includes(key)) throw new PLError(`${type.name} has no field \`${key}\``, loc);
      values.set(key, a.value);
    });
    const missing = names.find((n) => !values.has(n));
    if (missing) throw new PLError(`missing field \`${missing}\``, loc);
    const made = struct(type.name, names.map((n, i) => [n, this.asWritten(type.anns[i], this.own(values.get(n)), loc)]), type.ctor);
    if (this.how.identity && !type.ctor) made.own = true;
    return made;
  }

  lookup(name, env, loc) {
    const found = env.find(name);
    if (found?.moved) throw new PLError(movedMessage(name, found.moved), loc);
    if (found) return found.value;
    if (this.compiling && !builtin(canonicalName(name), this.cfg)) throw new PLError(`\`${name}\` is not known at compile time: \`comptime\` can only use functions`, loc);
    const spec = builtin(canonicalName(name), this.cfg);
    if (spec) return spec.constant ? spec.constant.value : { k: 'native', name, spec };
    if (name === 'self' && this.cfg.concurrency === 'actors') { const own = this.current.worksFor ?? this.current; return this.cfg.actorAddress === 'pid' ? own : own.ref ?? own; }
    if (this.cfg.actorAddress === 'name' && this.names.has(name)) return this.names.get(name);
    if (canonicalName(name) === 'free') throw new PLError('`free` only exists with manual memory management', loc);
    throw new PLError(foreignWordHint(name, this.cfg) ?? `\`${name}\` is not defined`, loc);
  }

  *evalArgs(nodes, env) {
    const out = [];
    for (const n of nodes) out.push(yield* this.ev(n, env));
    return out;
  }

  *callNode(node, env, piped) {
    const { callee } = node;
    const args = piped ? [piped.value, ...(yield* this.evalArgs(node.args, env))] : yield* this.evalArgs(node.args, env);
    // In prefix syntax a method call looks like any other call, so try methods before giving up.
    if (callee.type === 'Ident' && !env.find(callee.name)) {
      const method = this.findMethod(args[0], callee.name);
      if (method) return yield* this.call(method, args.slice(1), node.loc, this.alive(args[0], node.loc));
    }
    const f = yield* this.ev(callee, env);
    if (f?.k === 'fn' && this.last.has(node) && !f.native && !this.frameOf(env)?.later.length) return new Tail(f, args, node.loc);
    return yield* this.call(f, f?.spec?.alike ? this.alike(args, piped ? [null, ...node.args] : node.args, node.loc) : args, node.loc);
  }

  /** Numbers that belong together: the 2 in `max(x, 2)` is whatever x is. */
  alike(args, nodes, loc) {
    const other = args.find((v) => isNumeric(v) && !isInt(v) || v instanceof Decimal);
    return other === undefined ? args : this.evened(args.map((v, i) => (nodes[i] ? this.adapted(nodes[i], v, other, loc) : v)), loc);
  }

  alive(v, loc) {
    if (v?.freed) throw new PLError(`use after free: this ${v.type} was already released`, loc);
    return v;
  }

  /** What was said about a field where the type is declared. */
  declared(object, name) {
    const type = this.decls.get(object.type);
    return { type, field: (type?.whole ?? type?.variants.find((v) => v.name === object.ctor)?.fields ?? []).find((f) => f.name === name) };
  }

  /** Fails if a field belongs to another module that keeps it to itself. */
  visible(object, name, from, loc) {
    if (!from) return;
    const { type, field } = this.declared(object, name);
    const why = hiddenField(type, field, from, this.cfg);
    if (why) throw new PLError(why, loc);
  }

  field(object, name, loc, from) {
    this.alive(object, loc);
    if (object?.k === 'struct' && object.fields.has(name)) { this.visible(object, name, from, loc); return object.fields.get(name); }
    if (object?.k === 'address' && name === 'name') return object.name;
    if (object?.k === 'ref' && name === 'name' && !object.children && callsRegistries(this.cfg)) return object.address?.name ?? ''; // in no registry, so it has none
    const children = object?.k === 'ref' ? object.children : object?.k === 'task' ? object.ref?.children : null;
    if (children) {
      const child = children.find((c) => c.name === name);
      if (!child) throw new PLError(`${object.name} has no child called \`${name}\``, loc);
      return this.addressOf(child.ref);
    }
    if (object === null || object === NONE) throw new PLError(`cannot read \`${name}\` of ${object === null ? this.nil : 'None'}`, loc);
    throw new PLError(`${typeName(object)} has no field \`${name}\``, loc);
  }

  // ---- evaluation
  *block(body, env) {
    let last;
    for (const node of body) last = yield* this.ev(node, env);
    return last;
  }

  *scoped(body, env) { return yield* this.block(body, new Env(env)); }

  *ev(node, env) {
    if (++this.steps > this.maxSteps) throw new LimitError(`stopped after ${this.maxSteps / 1_000_000} million steps: an endless loop, or more work than the simulator allows${this.tasks.length > 1 && !this.preempts ? `. ${this.current.name} never waits, so nobody else got a turn` : ''}`, node.loc);
    if (this.preempts && ++this.slice > SLICE && this.tasks.length > 1) { this.slice = 0; yield always; }
    if (node.loc) this.lastLoc = node.loc;
    const { loc } = node;
    switch (node.type) {
      case 'Num': return node.isWide ? node.value : this.fit(node.value, loc);
      case 'Str': case 'Bool': case 'Char': case 'Bytes': return node.value;
      case 'Default': return yield* this.ev(node.value, this.globals);
      case 'Html': return yield* this.html(node, env);
      case 'Template': { let text = ''; for (const p of node.parts) text += format(yield* this.ev(p, env), this.nil); return text; }
      case 'Map': {
        const entries = [];
        for (const { key, value } of node.entries) entries.push([yield* this.ev(key, env), yield* this.ev(value, env)]);
        return dict(entries, this.how);
      }
      case 'Update': return yield* this.update(node, env);
      case 'Comptime': return this.constants.has(node) ? this.constants.get(node) : yield* this.ev(node.value, env);
      case 'Defer': this.frameOf(env).later.push({ node: node.value, env }); return undefined;
      case 'Using': {
        const file = yield* this.ev(node.value, env);
        if (file?.k !== 'file') throw new PLError(`\`using\` needs something to close, not ${typeName(file)}`, loc);
        const inner = new Env(env);
        this.introduce(node.name, file, false, inner, loc);
        try { return yield* this.block(node.body, inner); } finally { if (!file.closed) this.close(file, loc); }
      }
      case 'Null': return this.nil === 'None' ? NONE : null;
      case 'Ident': {
        if (node.isType) return { k: 'type', name: node.name };
        const value = this.lookup(node.name, env, loc);
        const now = (t) => { const own = env.find('#types')?.value.get(t?.name); return own ?? (t?.args ? { ...t, args: t.args.map(now) } : t); };
        if (node.reads && value.k === 'fn') return { ...value, reads: now(node.reads) };
        if (node.binds && value.k === 'fn') return { ...value, binds: new Map([...node.binds].map(([name, t]) => [name, now(t)])) };
        if (node.reads) return { ...value, spec: { ...value.spec, fn: (rt, [text], at) => readJson(rt, text, now(node.reads), at) } };
        // A variant without fields is a value as it stands.
        return value?.k === 'type' && value.ctor && !value.fields.length ? this.construct(value, [], loc) : value;
      }
      case 'Fn': if (env !== this.globals) this.define(node, env); return undefined;
      case 'Versions': {
        const values = node.arms[0].patterns.map((_, i) => env.find(slot(null, i)).value);
        const found = yield* this.choose(node.arms, values, env);
        if (!found) throw new PLError(`no clause of \`${node.name}\` takes (${values.map((v) => format(v, this.nil, true)).join(', ')})`, loc);
        return yield* this.block(found.arm.body, found.inner);
      }
      case 'TypeDecl': case 'AliasDecl': case 'TraitDecl': case 'ImplDecl': case 'ActorDecl': case 'ServerDecl': case 'SupervisorDecl': case 'ProtocolDecl': case 'RegistryDecl': case 'ExternDecl': case 'AnnotationDecl': return undefined;
      case 'Block': return yield* this.scoped(node.body, env);
      case 'List': {
        const items = this.evened((yield* this.evalArgs(node.items, env)).map((x) => this.own(x)), loc);
        if (!node.rest) return items;
        const rest = yield* this.ev(node.rest, env);
        if (!Array.isArray(rest)) throw new PLError(`the rest of a list has to be a list, not ${typeName(rest)}`, node.rest.loc ?? loc);
        this.costs(rest.length);
        return [...items, ...rest];
      }
      case 'Tuple': return tuple(yield* this.evalArgs(node.items, env));
      case 'Packed': {
        // Numbers in the source can be larger than an Int here, so they are taken as they are.
        const literal = (x) => (x.type === 'Num' && isWhole(x.value) ? BigInt(x.value) : x.type === 'Unary' && x.op === '-' && x.value.type === 'Num' && isWhole(x.value.value) ? -BigInt(x.value.value) : null);
        const known = node.items.map(literal);
        const others = yield* this.evalArgs(node.items.filter((_, i) => known[i] === null), env);
        return this.pack(node, known.map((n) => n ?? others.shift()), node.rest ? yield* this.ev(node.rest, env) : undefined, loc);
      }
      case 'Lambda': return this.closure(node, env);
      case 'Let': return yield* this.let(node, env);
      case 'Assign': return yield* this.assign(node, env);
      case 'Return': throw new Signal('return', node.value ? yield* this.ev(node.value, env) : undefined, loc);
      case 'Break': case 'Continue': throw Object.assign(new Signal(node.type.toLowerCase(), undefined, loc), { label: node.label });
      case 'Guard': if (!this.bool(yield* this.ev(node.cond, env), node.cond.loc ?? loc)) yield* this.scoped(node.body, env); return undefined;
      case 'Throw': {
        const v = yield* this.ev(node.value, env);
        throw new Signal('throw', typeof v === 'string' ? errorValue(v) : v, loc);
      }
      case 'If':
        if (this.bool(yield* this.ev(node.cond, env), node.cond.loc ?? loc)) return yield* this.scoped(node.then, env);
        if (!node.else) return undefined;
        return Array.isArray(node.else) ? yield* this.scoped(node.else, env) : yield* this.ev(node.else, env);
      case 'Match': {
        const v = yield* this.ev(node.subject, env);
        return yield* this.matchArms(node, v, env);
      }
      case 'ForIn': {
        let items = yield* this.ev(node.iter, env);
        const pairs = items?.k === 'map';
        if (pairs) items = [...items.entries.values()].map(tuple);
        if (pairs && !node.index) throw new PLError('a map gives two values each time: for key, value in ...', loc);
        items = this.items(items, node.iter.loc ?? loc);
        const mutable = this.cfg.mutability === 'mutable_default';
        for (const [i, item] of items.entries()) {
          const inner = new Env(env);
          let value = item;
          if (node.index) {
            const counts = this.cfg.indexed === 'pair' && !pairs;
            if (!counts && (item?.k !== 'tuple' || item.items.length !== 2)) throw new PLError(`two loop variables need pairs, like enumerate(...) gives, not ${typeName(item)}`, node.iter.loc ?? loc);
            this.introduce(node.index, counts ? i : item.items[0], mutable, inner, loc);
            if (!counts) [, value] = item.items;
          }
          this.introduce(node.name, this.own(value), mutable, inner, loc);
          if (yield* this.loopBody(node, inner)) break;
        }
        return undefined;
      }
      case 'Range': {
        const from = yield* this.ev(node.from, env);
        const to = yield* this.ev(node.to, env);
        return BUILTINS.range.fn(this, [from, node.inclusive && typeof to === 'number' ? to + 1 : to], loc);
      }
      case 'Collect': {
        const items = this.items(yield* this.ev(node.iter, env), node.iter.loc ?? loc);
        const out = [];
        for (const item of items) {
          const inner = new Env(env);
          this.introduce(node.name, item, false, inner, loc);
          if (!node.cond || this.bool(yield* this.ev(node.cond, inner), node.cond.loc ?? loc)) out.push(yield* this.ev(node.body, inner));
        }
        return out;
      }
      case 'CFor': {
        const outer = new Env(env);
        for (yield* this.ev(node.init, outer); this.bool(yield* this.ev(node.cond, outer), loc); yield* this.ev(node.step, outer)) {
          if (yield* this.loopBody(node, new Env(outer))) break;
        }
        return undefined;
      }
      case 'While':
        while (this.bool(yield* this.ev(node.cond, env), loc)) if (yield* this.loopBody(node, new Env(env))) break;
        return undefined;
      case 'Try': return yield* this.tryCatch(node, env);
      case 'Binary': return yield* this.binary(node, env);
      case 'Unary': {
        const v = yield* this.ev(node.value, env);
        if (node.op === '!') return !this.bool(v, loc);
        if (v instanceof Float) return float(-v.v);
        if (v instanceof Decimal) return new Decimal(-v.n, v.scale);
        if (v instanceof Sized) return this.sized(v.type, -BigInt(v.v), loc);
        if (!isInt(v)) throw new PLError(`cannot negate ${typeName(v)}`, loc);
        return this.whole('-', 0, v, loc);
      }
      case 'Pipe': {
        const failing = failingStep(node);
        if (failing) return yield* this.ev(failing, env);
        const value = yield* this.ev(node.left, env);
        if (node.right.type === 'Call') return yield* this.callNode(node.right, env, { value });
        return yield* this.call(yield* this.ev(node.right, env), [value], loc);
      }
      case 'Call': return yield* this.callNode(node, env);
      case 'MethodCall': return yield* this.methodCall(node, env);
      case 'Construct': {
        const type = this.lookup(node.name, env, loc);
        const args = [];
        for (const a of node.args) args.push({ name: a.name, value: yield* this.ev(a.value, env) });
        if ((type?.k === 'fn' || type?.k === 'native') && args.some((a) => a.name)) return yield* this.call(type, yield* this.byName(type, args, loc), loc);
        if (type?.k === 'native' && args.every((a) => !a.name)) return yield* this.call(type, args.map((a) => a.value), loc);
        if (type?.k !== 'type') throw new PLError(`\`${node.name}\` is not a type`, loc);
        return this.construct(type, args, loc);
      }
      case 'Field': {
        const object = yield* this.ev(node.object, env);
        return node.safe && object === null ? null : this.field(object, node.name, loc, node.from);
      }
      case 'FieldAlone': return yield* fieldAlone(this, node, loc);
      case 'Index': {
        const object = yield* this.ev(node.object, env);
        const i = yield* this.ev(node.index, env);
        if (object?.k === 'tuple' && i in object.items) return object.items[i];
        const { found, value, problem } = this.element(object, i, loc);
        if (this.cfg.indexing === 'optional') return this.optional(found, value);
        if (!found) throw new PLError(problem, loc);
        return value;
      }
      case 'Borrow': return yield* this.ev(node.value, env);
      case 'Propagate': {
        const v = yield* this.ev(node.value, env);
        if (v?.k !== 'variant' || !['Ok', 'Err', 'Some', 'None'].includes(v.name)) throw new PLError(`\`?\` needs a Result or Option, got ${typeName(v)}`, loc);
        if (v.name === 'Ok' || v.name === 'Some') return v.args[0];
        throw Object.assign(new Signal('return', v, loc), { failed: true });
      }
      case 'Await': return yield* this.await(yield* this.ev(node.value, env), loc);
      case 'Spawn': return yield* this.spawnNode(node, env);
      case 'ChanSend': {
        const ch = yield* this.ev(node.channel, env);
        const v = yield* this.ev(node.value, env);
        if (ch?.k !== 'channel') throw new PLError(`cannot send into ${typeName(ch)}`, loc);
        yield* this.wait(() => ch.queue.length < ch.size, loc);
        ch.queue.push(this.sent([node.value], [v], env, loc)[0]);
        return undefined;
      }
      case 'ChanRecv': {
        const ch = yield* this.ev(node.channel, env);
        if (ch?.k !== 'channel') throw new PLError(`cannot receive from ${typeName(ch)}`, loc);
        yield* this.wait(() => ch.queue.length > 0, loc);
        return ch.queue.shift();
      }
      case 'Tell': {
        const address = yield* this.ev(node.target, env);
        const delay = node.delay ? yield* this.milliseconds(node.delay, env) : null;
        const value = yield* this.message(node.message, env);
        if (delay === null) { yield* this.tell(address, value, loc); return node.gives ? address : undefined; }
        const rt = this;
        const due = this.timer(delay, undefined, !loc);
        // An address that makes no sense is noticed now. What an actor sends itself is for this life, and not for the one after a crash.
        const own = this.find(address, loc) === this.current ? this.current : null;
        this.spawn(function* () {
          yield* rt.wait(() => due.done, loc);
          const target = rt.find(address, loc);
          if (!(target?.done ?? true) && (!own || own === target)) yield* rt.tell(address, value, loc, Boolean(own));
        }, 'a delayed message');
        return node.gives ? address : undefined;
      }
      case 'Ask': {
        if (!applies('askResult', this.cfg) || this.cfg.askResult === 'crash') return yield* this.ask(node, env);
        let value;
        try { value = yield* this.ask(node, env); } catch (e) {
          if (!(e instanceof NoAnswer)) throw e;
          return this.outcome(e.message, null, loc);
        }
        return this.outcome(null, value, loc);
      }
      case 'Monitor': case 'Link': {
        const who = yield* this.ev(node.value, env);
        const watcher = this.current;
        const does = `\`${node.type.toLowerCase()}\` works on`;
        const target = node.type === 'Link' ? this.taskOf(who, loc, does) : this.find(who, loc, does);
        if (!target) {
          watcher.mailbox.push({ value: variant('Down', who, `nobody is registered as ${format(who, this.nil, true)}`), asked: null, loc });
          return undefined;
        }
        if (target === watcher) throw new PLError(`\`${node.type.toLowerCase()}\` needs another actor, not the one that runs it`, loc);
        if (node.type === 'Link') {
          if (target.done) throw new PLError(`cannot link to ${target.name}: it has already ended`, loc);
          target.links.set(watcher, loc);
          watcher.links.set(target, loc);
        } else {
          target.watchers.push({ watcher, who, loc });
          if (target.done) watcher.mailbox.push({ value: variant('Down', who, target.reason), asked: null, loc });
        }
        return undefined;
      }
      case 'Stop': throw new Signal('stop', undefined, loc);
      case 'Next': {
        const { task, pending } = this.serving(loc, 'next');
        if (!task.state.has(node.name)) throw new PLError(`\`${node.name}\` is not part of the state of ${task.name}`, loc);
        pending.set(node.name, yield* this.ev(node.value, env));
        return undefined;
      }
      case 'Finish': {
        const { task, pending } = this.serving(loc, node.value ? 'reply' : 'next');
        const old = node.delegated ? this.keep(env) : null;
        const value = node.value && !old ? yield* this.ev(node.value, env) : undefined;
        // All of it is worked out before anything changes, so a `?` in there changes nothing.
        const changes = [];
        for (const c of node.changes) {
          if (!task.state.has(c.name)) throw new PLError(`\`${c.name}\` is not part of the state of ${task.name}`, loc);
          changes.push([c.name, yield* this.ev(c.value, env)]);
        }
        for (const [name, to] of changes) pending.set(name, to);
        if (!node.value && task.item.hasFrom) task.item.later = true;
        if (old) this.delegate(node.value, old, loc);
        throw new Signal('return', value, loc);
      }
      case 'Reply': {
        const { item, task } = this.serving(loc, 'reply');
        const value = yield* this.ev(node.value, env);
        if (!item.asked) throw new PLError(`${task.name} cannot reply: this message was sent without waiting`, loc);
        if (item.asked.done) throw new PLError(`${task.name} already replied to this message`, loc);
        Object.assign(item.asked, { done: true, value: this.copies ? deepCopy(value) : value });
        return undefined;
      }
      case 'Receive': {
        const { mailbox } = this.current;
        const due = node.after ? this.timer(yield* this.milliseconds(node.after.ms, env)) : null;
        for (;;) {
          yield* this.wait(() => mailbox.length > 0 || due?.done, loc);
          if (!mailbox.length) return yield* this.scoped(node.after.body, env);
          const { value } = mailbox.shift();
          const found = yield* this.choose(node.arms, [value], env);
          if (!found && this.cfg.unknownMessage === 'skip') { this.print(`[${this.current.name} skipped ${format(value, this.nil, true)}]`); continue; }
          this.cancel(due);
          return yield* this.follow(found, node, value);
        }
      }
      default: throw new PLError(`cannot run ${node.type}`, loc);
    }
  }

  /** Messages may use constructors nobody declared: Check("/health", self). A message called Filter is no list function. */
  *message(node, env) {
    const name = node.type === 'Call' && node.callee.type === 'Ident' ? node.callee.name : node.type === 'Ident' ? node.name : '';
    if (/^\p{Lu}/u.test(name) && (checksMessages(this.cfg) || !env.find(name)) && !BUILT_IN_VALUES.has(name)) return variant(name, ...this.sent(node.args ?? [], yield* this.evalArgs(node.args ?? [], env), env, node.loc));
    const value = yield* this.ev(node, env);
    return this.sent(node.args ?? [node], [value], env, node.loc)[0];
  }

  /** Values on their way to another task: copied, handed over or shared. Addresses and channels are always shared. */
  sent(nodes, values, env, loc) {
    if (this.moves) {
      for (const n of nodes) {
        const binding = n.type === 'Ident' ? env.find(n.name) : null;
        if (binding && isData(binding.value)) binding.moved = loc;
      }
    }
    return this.copies || this.copiesValues ? values.map(deepCopy) : values;
  }

  *tell(address, value, loc, own = false) {
    const target = this.find(address, loc);
    if (!target || target.done) {
      if (this.cfg.lostMessage === 'drop') return;
      throw new PLError(`${format(value, this.nil, true)} cannot be delivered: ${target ? `${target.name} has stopped` : `nobody is registered as ${format(address, this.nil, true)}`}`, loc);
    }
    this.receiver(address, loc);
    const receipt = this.current.receipt ? this.current : null;
    this.current.receipt = false;
    yield* this.deliver(address, { value, asked: null, loc, receipt, own: own || target === this.current });
  }

  /** Sends a message and waits for the reply. */
  *ask(node, env) {
    const { loc } = node;
    const address = yield* this.ev(node.target, env);
    const limit = node.limit ? yield* this.milliseconds(node.limit, env) : this.cfg.askTimeout === 'limit' ? CALL_LIMIT : null;
    const target = this.receiver(address, loc);
    const value = yield* this.message(node.message, env);
    if (target === this.current) throw new PLError('an actor that waits for its own reply would wait forever', loc);
    if (target.done) throw new NoAnswer(address.k === 'task' ? `this process id is stale: ${target.name} has ${target.reason === 'normal' ? 'stopped' : 'crashed'} since` : `${target.name} has stopped`, loc);
    if (target.ref?.actor.node.type !== 'ServerDecl') throw new PLError(sayActor(`${target.name} is not a server, so it cannot answer. Send it \`self\` and wait with receive`, this.cfg), loc);
    const item = { value, asked: { done: false, value: undefined, problem: null }, from: this.current, loc };
    const due = limit === null ? null : this.timer(limit);
    yield* this.deliver(address, item, due);
    // A message moves along when its actor restarts, so what counts is who holds it now.
    yield* this.wait(() => item.asked.done || item.holder.done || due?.done, loc);
    if (!item.asked.done) item.asked.over = true; // a reply that still comes is for nobody
    if (!item.asked.done && !item.holder.done) throw new NoAnswer(`${item.holder.name} did not answer${value.k === 'variant' ? ` ${value.name}` : ''} within ${limit} ms`, loc);
    this.cancel(due);
    if (item.asked.problem) throw new NoAnswer(item.asked.problem, loc);
    if (item.asked.done) return item.asked.value;
    const { name, reason } = item.holder;
    throw new NoAnswer(`${name} ${{ normal: 'stopped before it answered', shutdown: 'was shut down before it answered' }[reason] ?? `crashed while answering: ${reason}`}`, loc);
  }

  *update(node, env) {
    const { loc } = node;
    const object = this.alive(yield* this.ev(node.object, env), loc);
    if (object?.k !== 'struct') throw new PLError(`${typeName(object)} has no fields to change`, loc);
    if (node.ctor && node.ctor !== (object.ctor ?? object.type)) throw new PLError(`this is ${object.ctor ?? object.type}, not ${node.ctor}`, loc);
    const fields = new Map(object.fields);
    for (const { name, value } of node.changes) {
      if (!fields.has(name)) throw new PLError(`${object.ctor ?? object.type} has no field \`${name}\``, loc);
      this.visible(object, name, node.from, loc);
      fields.set(name, this.asWritten(this.declared(object, name).field?.ann, yield* this.ev(value, env), loc));
    }
    return this.own({ ...object, fields });
  }

  /** What is at an index or key, if anything. */
  element(object, i, loc) {
    if (object?.k === 'map') {
      const entry = object.entries.get(keyOf(i, this.how));
      return { found: Boolean(entry), value: entry?.[1], problem: `there is no ${format(i, this.nil, true)} in this map` };
    }
    if (typeof object === 'string' && this.cfg.textAccess !== 'direct') throw new PLError(noAccess(this.cfg), loc);
    if (object instanceof Bytes && this.cfg.textAccess !== 'direct') throw new PLError(noBytes(this.cfg), loc);
    const items = typeof object === 'string' ? this.characters(object) : object instanceof Bytes ? this.octets(object.data) : object;
    if (!Array.isArray(items)) throw new PLError(`cannot index ${typeName(object)}`, loc);
    if (!isInt(i)) throw new PLError(`an index must be Int, got ${typeName(i)}`, loc);
    return { found: i >= 0 && i < items.length, value: items[Number(i)], problem: `index ${format(i)} is out of range (length ${items.length})` };
  }

  *spawnNode(node, env) {
    const rt = this;
    const { value } = node;
    if (value.type !== 'Call') throw new PLError('spawn needs a call, like spawn work()', node.loc);
    const f = yield* this.ev(value.callee, env);
    const args = this.sent(value.args, yield* this.evalArgs(value.args, env), env, node.loc);
    if (f?.k === 'actor') {
      const parent = node.under ? this.supervisorOf(yield* this.ev(node.under, env), node.loc) : null;
      const ref = yield* this.actorRef(f, args, node.loc, parent);
      const address = yield* this.register(node, ref, env);
      if (address?.taken) return address.taken;
      parent?.children.push({ name: null, restart: 'transient', ref, dynamic: true });
      this.startActor(ref);
      return address ?? this.addressOf(ref);
    }
    if (node.address || node.as || node.under) throw new PLError('only actors can be registered or supervised, not a function', node.loc);
    return this.spawn(function* () { yield* rt.call(f, args, node.loc); }, f?.name);
  }

  // ---- actors
  /** What stays the same through every life of an actor. Supervisors prepare their children too. */
  *actorRef(actor, args, loc, parent) {
    const { node } = actor;
    const ref = { k: 'ref', name: shortName(actor.name), actor, args, loc, parent, task: null, restarts: 0, starter: this.current };
    if (node.type !== 'SupervisorDecl') return ref;
    for (let p = parent; p; p = p.parent) if (p.actor === actor) throw new PLError(`${actor.name} supervises itself, so it would never finish starting`, loc);
    Object.assign(ref, { children: [], recent: [] });
    const env = this.startEnv(node, args, loc);
    for (const c of node.children) {
      const f = yield* this.ev(c.value.callee, env);
      if (f?.k !== 'actor') throw new PLError(`a supervisor starts actors, not ${typeName(f)}`, c.loc);
      const child = yield* this.actorRef(f, yield* this.evalArgs(c.value.args, env), c.loc, ref);
      yield* this.register(c, child, env);
      ref.children.push({ name: c.as ?? null, restart: c.restart, ref: child });
    }
    return ref;
  }

  /** Files an actor under the name or address given with `as`. Names of actors that are gone can be used again. */
  *register(node, ref, env) {
    if (node.as && this.cfg.actorAddress !== 'name') return null; // the name of a child
    const address = node.address ? yield* this.ev(node.address, env) : node.as;
    if (!address) return null;
    if (node.address) this.registryOf(address, node.loc);
    const holder = this.names.get(this.nameOf(address));
    if (holder && !holder.task?.done && node.unlessTaken) return { taken: address };
    if (holder && !(holder.task?.done)) throw new PLError(`${holder.name} is already registered as ${node.address ? format(address, this.nil, true) : `\`${address}\``}`, node.loc);
    this.names.set(this.nameOf(address), ref);
    if (node.address) ref.address = address;
    return node.address ? address : null;
  }

  /** Addresses with the same content are the same address. */
  nameOf(address) { return address?.k === 'address' ? `${format(address)}${address.node && address.node !== this.nodes?.[0] ? ` ${address.node.id}` : ''}` : address; }

  /** Checks an address and finds the registry in it. */
  registryOf(address, loc) {
    if (address?.k === 'address') return address.registry;
    if (callsRegistries(this.cfg)) throw new PLError(`${format(address, this.nil, true)} is no address: ask a registry for one, like ${[...this.registries][0] ?? 'users'}("name")`, loc);
    if (typeof address !== 'string') throw new PLError(`an address is a string, not ${typeName(address)}`, loc);
    const parts = splitAddress(address, this.cfg);
    if (!parts) throw new PLError(`${JSON.stringify(address)} is not an address: write ${JSON.stringify(joinAddress('name', 'registry', this.cfg))}`, loc);
    if (!this.registries.has(parts.registry)) throw new PLError(`there is no registry called \`${parts.registry}\``, loc);
    return parts.registry;
  }

  supervisorOf(address, loc) {
    const { ref } = this.taskOf(address, loc, '`under` takes');
    if (!ref?.children) throw new PLError(`${ref?.name ?? 'this task'} is not a supervisor`, loc);
    if (ref.task.done) throw new PLError(`${ref.name} has stopped, so it cannot take new actors`, loc);
    return ref;
  }

  /** Begins a life of an actor: the first one, or another after a crash. */
  startActor(ref) {
    const rt = this;
    const { actor, args, task: last } = ref;
    const { node } = actor;
    // Generators start lazily, so `serve` finds ref.task in place when it begins.
    const task = this.spawn({
      ServerDecl: () => rt.serve(node, args, ref),
      SupervisorDecl: () => rt.wait(() => false, ref.loc),
      ActorDecl: function* () { for (;;) yield* rt.scoped(node.body, rt.globals); },
    }[node.type], ref.name);
    task.ref = ref;
    task.node = last?.node ?? ref.parent?.task?.node ?? task.node;
    ref.task = task;
    // A process id belongs to one life of an actor, so its waiting messages end with it. So do those that it sent itself.
    if (last && this.cfg.actorAddress !== 'pid') for (const item of last.mailbox.splice(0).filter((i) => !i.own)) { item.holder = task; task.mailbox.push(item); }
    if (ref.children) {
      ref.recent = [];
      // Only the children in its declaration come back with a supervisor.
      ref.children = ref.children.filter((c) => !c.dynamic);
      for (const c of ref.children) this.startActor(c.ref);
    }
    return task;
  }

  addressOf(ref) { return this.cfg.actorAddress === 'pid' ? ref.task : ref; }

  taskOf(address, loc, does) {
    const task = this.find(address, loc, does);
    if (!task) throw new NoAnswer(`nobody is registered as ${format(address, this.nil, true)}`, loc);
    return task;
  }

  /** The task behind an address, or null if nobody has that name. */
  find(address, loc, does = 'messages go to') {
    if (address?.k === 'ref') return address.task;
    if (address?.k === 'task') return address;
    if ((typeof address === 'string' || address?.k === 'address') && this.cfg.actorAddress === 'registry') {
      this.registryOf(address, loc);
      return this.names.get(this.nameOf(address))?.task ?? null;
    }
    throw new PLError(`${does} actors, not ${typeName(address)}`, loc);
  }

  /** Whether an address leads to this kind of server or to one that keeps this protocol, also when it is gone. */
  leadsToKind(address, kind, loc) {
    const task = this.find(address, loc, '`actors.as` works on');
    if (task && !task.ref) return false;
    const own = task ? task.ref.actor : this.globals.find(this.holds.get(this.registryOf(address, loc)))?.value;
    if (!own || own.node === kind.node) return Boolean(own);
    if (kind.k !== 'protocol') return false;
    const text = (t) => (t ? `${t.name}(${(t.args ?? []).map(text)})` : 'Unit');
    const shape = (m) => `${m.kind} ${m.name}(${m.params.map((p) => text(p.ann))}) ${text(m.ret)}`;
    const accepted = new Set((own.node.handlers ?? own.node.messages ?? []).map(shape));
    return kind.node.messages.every((m) => accepted.has(shape(m)));
  }

  receiver(address, loc) {
    const task = this.taskOf(address, loc);
    if (task.ref?.children) throw new PLError(`${task.name} is a supervisor and takes no messages. Send them to its children`, loc);
    return task;
  }

  /** Messages to an actor that is gone are dropped, as nobody is left to read them. */
  *deliver(address, item, due = null) {
    item.holder = this.taskOf(address, item.loc);
    const full = () => { item.holder = this.taskOf(address, item.loc); return !item.holder.done && item.holder !== this.current && item.holder.mailbox.length >= MAILBOX_SIZE; }; // nobody can wait for itself
    if (this.cfg.mailbox === 'bounded' && !item.receipt) yield* this.wait(() => !full() || due?.done, item.loc);
    if (!item.holder.done && !due?.done) item.holder.mailbox.push(item);
  }

  /** Something happened to a connection of this actor, or its last message with a receipt is done. */
  rouse(task) { if (!task.done) task.mailbox.push({ value: variant('Ready'), asked: null, loc: null }); }

  /** Ends the running actor, for a reason that others may hear. */
  leave(reason) { throw new Signal('stop', reason, null); }

  /** Ends another task wherever it stands, and nobody is told that something went wrong. What it put off still runs. */
  cut(task) {
    if (!task || task.done) return;
    this.retire(task, '');
    if (task.future) Object.assign(task.future, { done: true, value: undefined, error: new PLError('nobody needs it any more', null) });
    this.announce(task);
  }

  /** Making something large counts as many steps, and nothing can be so large that the page has no room for it. */
  costs(size) {
    if (size > MAX_SIZE) throw new LimitError(`stopped: this has more than ${MAX_SIZE / 1_000_000} million parts, which is more than the simulator has room for`, this.lastLoc);
    this.steps += size >> 6;
  }

  /** What the names of a handler stand for right now, as its server goes on and changes them. */
  keep(env) {
    if (!env || env === this.globals) return env;
    const kept = new Env(this.keep(env.parent), env.isFunction);
    for (const [name, slot] of env.vars) kept.vars.set(name, { ...slot });
    return kept;
  }

  /** Lets another process work out the reply. It holds the message now, so whoever waits hears how it ends. */
  delegate(value, env, loc) {
    const rt = this;
    const { current: server } = this;
    const { item } = server;
    const task = this.spawn(function* () {
      let result;
      try { result = yield* rt.ev(value, env); } catch (e) {
        if (!(e instanceof Signal) || e.kind !== 'return') throw e;
        result = e.value;
      }
      if (item.asked) Object.assign(item.asked, { done: true, value: rt.copies ? deepCopy(result) : result });
    }, `${server.name}.${item.value.name ?? item.value.ctor}`);
    Object.assign(task, { worksFor: server, waitLoc: loc });
    item.holder = task;
  }

  /** Gives a reply to somebody who waits, and says whether anybody still did. */
  replyTo({ item, ret }, value) {
    value = this.asWritten(ret, value, item.loc);
    const { asked, from } = item;
    if (!asked || asked.done || asked.over || from.done) return false;
    Object.assign(asked, { done: true, value: this.copies ? deepCopy(value) : value });
    return true;
  }

  /** What the running handler is working on. */
  serving(loc, word) {
    const task = this.current;
    if (!task.item || !task.state) throw new PLError(`\`${word}\` only works inside a message handler`, loc);
    return { task, item: task.item, pending: task.pending };
  }

  startEnv(node, args, loc) {
    if (args.length !== node.params.length) throw new PLError(`${node.name} takes ${node.params.length} argument${node.params.length === 1 ? '' : 's'}, got ${args.length}`, loc);
    const env = new Env(this.globals, true);
    node.params.forEach((p, i) => env.declare(p.name, this.asWritten(p.ann, args[i], loc), false));
    return env;
  }

  /** The loop every server shares: take a message, run its handler, answer, move to the next state. */
  *serve(node, args, ref) {
    const { task, loc } = ref;
    const assigns = !setsNextState(this.cfg);
    const state = new Env(this.startEnv(node, args, loc), true);
    for (const v of node.state) state.declare(v.name, this.asWritten(v.ann, yield* this.ev(v.value, state), v.loc), assigns);
    task.state = state.vars;
    let first = node.inLibrary || runsStart(this.cfg) ? node.handlers.find((m) => m.name === 'Start') : null;
    for (;;) {
      if (!first) yield* this.wait(() => task.mailbox.length > 0, loc);
      const item = first ? { value: variant('Start'), asked: null, loc: first.loc } : task.mailbox.shift();
      first = null;
      if (item.stops) throw new Signal('stop', undefined, loc);
      Object.assign(task, { item, pending: new Map() });
      const result = yield* this.handle(node, item, state);
      for (const [name, value] of task.pending) state.vars.get(name).value = value;
      if (item.asked && !item.asked.done && !item.later && item.holder === task) {
        if (repliesAnytime(this.cfg)) throw new PLError(`the handler for ${item.value.name} finished without a reply`, item.loc);
        Object.assign(item.asked, { done: true, value: this.copies ? deepCopy(result) : result });
      }
      task.item = null;
      if (item.receipt) this.rouse(item.receipt);
    }
  }

  *handle(node, item, state) {
    const { value, asked, loc } = item;
    const name = value?.k === 'struct' ? value.ctor ?? value.type : value?.name;
    const named = node.handlers.filter((m) => m.name === name);
    const count = value?.k === 'struct' ? value.fields.size : value?.args?.length;
    const handler = named.find((m) => m.params.length === count) ?? named[0];
    if (!handler && this.cfg.unknownMessage === 'skip') {
      this.print(`[${node.name} skipped ${format(value, this.nil, true)}]`);
      if (asked) Object.assign(asked, { done: true, problem: `${node.name} has no handler for ${format(value, this.nil, true)}` });
      return undefined;
    }
    if (!handler) throw new PLError(`${node.name} has no handler for ${format(value, this.nil, true)}`, loc);
    if (handler.kind === 'down' && asked) throw new PLError('`down` only takes news about actors that ended', loc);
    if (handler.kind === 'cast' && asked) throw new PLError(`${handler.name} is a cast: it never replies, so do not wait for it`, loc);
    if (handler.kind === 'call' && !asked) throw new PLError(`${handler.name} is a call: its sender has to wait for the reply`, loc);
    const args = value.k === 'struct' ? [...value.fields.values()] : value.args;
    if (args.length !== handler.params.length) throw new PLError(`${handler.name} carries ${handler.params.length} value${handler.params.length === 1 ? '' : 's'}, got ${args.length}`, loc);
    const env = new Env(state);
    handler.params.forEach((p, i) => env.declare(versionsOf(handler) ? slot(p, i) : p.name, this.asWritten(p.ann, args[i], loc), this.cfg.mutability === 'mutable_default'));
    if (handler.from) {
      env.declare(handler.from, { k: 'caller', item, ret: handler.ret }, false);
      // Without a type for its reply, a handler has no way to say that it replies now.
      Object.assign(item, { hasFrom: true, later: !handler.ret });
    }
    const rt = this;
    try {
      return yield* this.framed(env, function* () {
        const last = yield* rt.block(handler.body, env);
        return rt.cfg.returnStyle === 'implicit' ? last : undefined;
      });
    } catch (e) {
      if (e instanceof Signal && e.kind === 'return') return e.value;
      throw e;
    }
  }

  /** The compiler knows what a place holds. Here, what is in it already says which type of number that is. */
  likewise(old, v, loc) {
    if (this.cfg.typing !== 'static' || !isInt(v)) return v;
    const name = typeName(old);
    return this.adjusts({ name }) ? this.asWritten({ name }, v, loc) : v;
  }

  *loopBody({ body, label }, env) {
    try {
      yield* this.block(body, env);
    } catch (e) {
      if (!(e instanceof Signal) || (e.kind !== 'break' && e.kind !== 'continue') || (e.label && e.label !== label)) throw e;
      return e.kind === 'break';
    }
    return false;
  }

  *tryCatch(node, env) {
    try {
      return yield* this.scoped(node.body, env);
    } catch (e) {
      let caught;
      if (e instanceof Signal && e.kind === 'throw') caught = e.value;
      else if (e instanceof PLError && !(e instanceof LimitError)) caught = errorValue(e.message);
      else throw e;
      const inner = new Env(env);
      inner.declare(node.name, caught, false);
      return yield* this.block(node.handler, inner);
    }
  }

  *let(node, env) {
    const value = this.asWritten(node.ann, this.own(yield* this.ev(node.value, env)), node.loc);
    const mutable = this.cfg.mutability === 'mutable_default' || Boolean(node.mutable);
    if (node.pattern) {
      let parts;
      if (!this.waysOf(node).some(([p]) => this.matches(p, value, parts = new Env(null, true)))) throw new PLError(`${format(value, this.nil, true)} is no \`${node.pattern.type === 'PCtor' ? node.pattern.name : printPattern(node.pattern, this.cfg)}\``, node.loc);
      for (const n of node.names) this.bind(n, parts.vars.get(n)?.value, mutable, env, node.loc);
      return undefined;
    }
    if (node.names.length === 1) {
      const [name] = node.names;
      const existing = env.findLocal(name);
      if (existing && ((node.implicit && existing.mutable) || this.current?.state?.get(name) === existing)) this.reassign(existing, name, value, node.loc);
      else this.bind(name, value, mutable, env, node.loc);
      return undefined;
    }
    const items = value?.k === 'tuple' ? value.items : Array.isArray(value) ? value : null;
    if (!items || items.length !== node.names.length) throw new PLError(`cannot split ${typeName(value)} into ${node.names.length} names`, node.loc);
    node.names.forEach((n, i) => this.bind(n, items[i], mutable, env, node.loc));
    return undefined;
  }

  /** Gives a name a value for the first time, or hides what it meant before. */
  bind(name, value, mutable, env, loc) {
    this.introduce(name, value, mutable, env, loc);
    if (this.cfg.cleanup === 'scope' && value?.k === 'file') this.frameOf(env).opened.push(value);
  }

  introduce(name, value, mutable, env, loc) {
    if (this.reuse !== 'shadow' && name !== '_' && !name.startsWith(LOOP_ITEM) && env.findLocal(name) && !(this.reuse === 'block' && env.vars.has(name))) throw new PLError(rebindMessage(name, this.cfg), loc);
    env.declare(name, value, mutable);
  }

  reassign(binding, name, value, loc) {
    if (!binding.mutable) throw new PLError(this.current?.state?.get(name) === binding ? stateMessage(name, this.cfg) : immutableMessage(name, this.cfg), loc);
    binding.value = this.likewise(binding.value, value, loc);
  }

  *assign(node, env) {
    const { target, loc } = node;
    if (target.type === 'Ident') {
      const value = this.own(yield* this.ev(node.value, env));
      const binding = env.find(target.name);
      if (!binding) throw new PLError(`\`${target.name}\` is not defined`, loc);
      this.reassign(binding, target.name, value, loc);
      return undefined;
    }
    if (target.type !== 'Field' && target.type !== 'Index') throw new PLError('only names, fields and elements can be assigned to', loc);
    const root = heldBy(target, this.byField);
    const binding = root.type === 'Ident' ? env.find(root.name) : null;
    if (binding && !binding.mutable && this.cfg.mutability !== 'mutable_default') throw new PLError(immutableMessage(root.name, this.cfg), loc);
    if (root.type === 'Field') {
      const holder = yield* this.ev(root.object, env);
      const { type, field } = holder?.k === 'struct' ? this.declared(holder, root.name) : {};
      if (field && !field.mutable) throw new PLError(fixedField(root.name, type.name, this.cfg), loc);
    }
    const object = this.alive(yield* this.ev(target.object, env), loc);
    if (target.type === 'Field') {
      this.field(object, target.name, loc, target.from);
      const value = this.own(yield* this.ev(node.value, env));
      object.fields.set(target.name, object.k === 'struct' ? this.asWritten(this.declared(object, target.name).field?.ann, value, loc) : value);
      return undefined;
    }
    const i = yield* this.ev(target.index, env);
    if (object?.k === 'map') { object.entries.set(keyOf(i, this.how), [i, this.own(yield* this.ev(node.value, env))]); return undefined; }
    if (!Array.isArray(object) || !Number.isInteger(i) || i < 0 || i >= object.length) throw new PLError(`index ${format(i)} is out of range`, loc);
    object[i] = this.likewise(object[i], this.own(yield* this.ev(node.value, env)), loc);
    return undefined;
  }

  *binary(node, env) {
    const { op, loc } = node;
    let a = yield* this.ev(node.left, env);
    if (op === '&&') return this.bool(a, loc) && this.bool(yield* this.ev(node.right, env), loc);
    if (op === '||') return this.bool(a, loc) || this.bool(yield* this.ev(node.right, env), loc);
    if (op === '??') return a === null ? yield* this.ev(node.right, env) : a;
    let b = yield* this.ev(node.right, env);
    [a, b] = [this.adapted(node.left, a, b, loc), this.adapted(node.right, b, a, loc)];
    if (op === '==') return equal(a, b, this.how);
    if (op === '!=') return !equal(a, b, this.how);
    if (op === '<' || op === '>' || op === '<=' || op === '>=') {
      const order = this.compare(a, b, loc);
      return op === '<' ? order < 0 : op === '>' ? order > 0 : op === '<=' ? order <= 0 : order >= 0;
    }
    return this.arithmetic(op, a, b, loc);
  }

  *methodCall(node, env) {
    const object = yield* this.ev(node.object, env);
    if (node.safe && object === null) return null;
    let args = yield* this.evalArgs(node.args, env);
    this.alive(object, node.loc);
    const method = this.findMethod(object, node.name);
    if (node.names) {
      if (!method) throw new PLError(`\`${node.name}\` takes its arguments by position`, node.loc);
      args = yield* this.byName(method, args.map((value, i) => ({ name: node.names[i], value })), node.loc);
    }
    if (method) return yield* this.call(method, args, node.loc, object);
    if (object?.k === 'struct' && object.fields.has(node.name)) return yield* this.call(object.fields.get(node.name), args, node.loc);
    const spec = builtin(canonicalName(node.name), this.cfg);
    if (!spec || object?.k === 'struct' || onlyFunctions(this.cfg)) throw new PLError(`${typeName(object)} has no method \`${node.name}\`${object?.k === 'struct' ? '' : asFunction(node.name, typeName(object), this.cfg)}`, node.loc);
    return yield* this.callBuiltin(node.name, spec, [object, ...args], node.loc);
  }

  // ---- patterns
  /** The first branch whose patterns and condition fit, and the names it gives. */
  *choose(arms, values, env) {
    for (const arm of arms) {
      // The condition is asked again for each side of an `or`.
      for (const way of this.waysOf(arm)) {
        const inner = new Env(env);
        if (!way.every((p, i) => this.matches(p, values[i], inner))) continue;
        if (!arm.when || this.bool(yield* this.ev(arm.when, inner), arm.when.loc)) return { arm, inner };
      }
    }
    return null;
  }

  /** The patterns of a branch without any `or`, which stay the same for the whole run. */
  waysOf(arm) {
    if (!this.ways.has(arm)) this.ways.set(arm, eachWay(arm.patterns ?? [arm.pattern], arm.loc));
    return this.ways.get(arm);
  }

  *matchArms(node, value, env) {
    return yield* this.follow(yield* this.choose(node.arms, [value], env), node, value);
  }

  *follow(found, node, value) {
    if (found) return yield* this.block(found.arm.body, found.inner);
    if (this.cfg.matching === 'switch' && node.type === 'Match') return undefined;
    throw new PLError(`no branch matches ${format(value, this.nil, true)}`, node.loc);
  }

  /** Known text or bytes around one open part. */
  matchesJoined({ before, after, items: [part] }, v, env) {
    const isText = typeof (before ?? after) === 'string';
    if (isText ? typeof v !== 'string' : !(v instanceof Bytes)) return false;
    const [all, start, end] = isText ? [v, before ?? '', after ?? ''] : [v.data, before?.data ?? [], after?.data ?? []];
    const last = all.length - end.length;
    if (last < start.length) return false;
    const same = (known, at) => (isText ? all.startsWith(known, at) : known.every((n, i) => n === all[at + i]));
    if (!same(start, 0) || !same(end, last)) return false;
    const open = all.slice(start.length, last);
    return this.matches(part, isText ? open : new Bytes(open), env);
  }

  /** Numbers and bytes one after the other. A size that cannot be is one that does not fit. */
  matchesPacked({ items, units, rest }, data, env) {
    const sizes = new Map();
    let at = 0; // in bits
    const left = () => data.length - at / 8;
    const sizeOf = (n) => (n.type === 'Num' ? BigInt(n.value) : n.type === 'Ident' ? sizes.get(n.name) : { '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b }[n.op](sizeOf(n.left), sizeOf(n.right)));
    for (const [i, item] of items.entries()) {
      const unit = units[i];
      let value;
      if (!unit || unit.name === 'Bytes') {
        const size = unit ? sizeOf(unit.size) : BigInt(item.value.data.length);
        if (size < 0n || size > left()) return false;
        value = new Bytes(data.slice(at / 8, at / 8 + Number(size)));
        at += Number(size) * 8;
      } else {
        const width = unit.name === 'Bits' ? unit.size : Number(unit.name.slice(1));
        if (isFloatUnit(unit)) {
          if (at + width > data.length * 8) return false;
          const view = new DataView(Uint8Array.from(data.slice(at / 8, (at + width) / 8)).buffer);
          at += width;
          if (!this.matches(item, new Float(width === 32 ? view.getFloat32(0, unit.little) : view.getFloat64(0, unit.little)), env)) return false;
          continue;
        }
        if (at + width > data.length * 8) return false;
        let n = 0n;
        if (unit.name === 'Bits') for (let b = at; b < at + width; b++) n = (n << 1n) | BigInt((data[b >> 3] >> (7 - (b % 8))) & 1);
        else { const own = data.slice(at / 8, (at + width) / 8); for (const byte of unit.little ? own.reverse() : own) n = (n << 8n) | BigInt(byte); }
        if (unit.name[0] === 'I') n = BigInt.asIntN(width, n);
        at += width;
        if (item.type === 'PBind') sizes.set(item.name, n);
        if (item.type === 'PLiteral') { if (n !== BigInt(item.value)) return false; continue; }
        value = this.sizes.has(unit.name) ? new Sized(unit.name, smallest(n)) : smallest(n);
      }
      if (!this.matches(item, value, env)) return false;
    }
    return rest ? this.matches(rest, new Bytes(data.slice(at / 8)), env) : left() === 0;
  }

  /** The bytes that `<<...>>` makes. */
  pack({ items, units }, values, rest, loc) {
    let bits = '';
    values.forEach((v, i) => {
      const unit = units[i], where = items[i].loc ?? loc;
      if (!unit || unit.name === 'Bytes') {
        if (!(v instanceof Bytes)) throw new PLError(`this part is stored as Bytes, and this is ${typeName(v)}`, where);
        bits += v.data.map((n) => n.toString(2).padStart(8, '0')).join('');
        return;
      }
      if (isFloatUnit(unit)) {
        if (!isNumeric(v)) throw new PLError(`this part is stored as ${unit.name}, and this is ${typeName(v)}`, where);
        const view = new DataView(new ArrayBuffer(unit.name === 'F32' ? 4 : 8));
        if (unit.name === 'F32') view.setFloat32(0, Number(plainNumber(v)), unit.little); else view.setFloat64(0, Number(plainNumber(v)), unit.little);
        bits += [...new Uint8Array(view.buffer)].map((n) => n.toString(2).padStart(8, '0')).join('');
        return;
      }
      if (!isWhole(v)) throw new PLError(`this part is stored as ${unit.name}, and this is ${typeName(v)}`, where);
      const n = BigInt(plainNumber(v));
      const [low, high] = unit.name === 'Bits' ? [0n, (1n << BigInt(unit.size)) - 1n] : sizeLimits(unit.name);
      if (n < low || n > high) throw new PLError(`${n} does not fit in ${unit.name === 'Bits' ? `${unit.size} bits` : unit.name}, which goes from ${low} to ${high}`, where);
      const width = unit.name === 'Bits' ? unit.size : Number(unit.name.slice(1));
      const digits = BigInt.asUintN(width, n).toString(2).padStart(width, '0');
      bits += unit.little ? digits.match(/.{8}/g).reverse().join('') : digits;
    });
    if (rest !== undefined && !(rest instanceof Bytes)) throw new PLError(`the rest of some bytes has to be Bytes, not ${typeName(rest)}`, loc);
    return new Bytes([...(bits.match(/.{8}/g) ?? []).map((x) => parseInt(x, 2)), ...(rest?.data ?? [])]);
  }

  matches(p, v, env) {
    switch (p.type) {
      case 'PWild': return true;
      case 'PWhole':
        if (!this.matches(p.pattern, v, env)) return false;
        this.introduce(p.name, this.own(v), false, env, p.nameLoc ?? p.loc);
        return true;
      case 'PBind': this.introduce(p.name, this.own(v), false, env, p.loc); return true;
      case 'PLiteral': return equal(p.value, v);
      case 'PJoin': return this.matchesJoined(p, v, env);
      case 'PBytes': return v instanceof Bytes && this.matchesPacked(p, v.data, env);
      case 'PTuple': return v?.k === 'tuple' && v.items.length === p.items.length && p.items.every((x, i) => this.matches(x, v.items[i], env));
      case 'PList':
        if (!Array.isArray(v) || (p.rest ? v.length < p.items.length : v.length !== p.items.length)) return false;
        return p.items.every((x, i) => this.matches(x, v[i], env)) && (!p.rest || this.matches(p.rest, v.slice(p.items.length), env));
      default: {
        const own = p.among?.find((x) => x.name === (v?.ctor ?? v?.type));
        if (own) return this.matches(own, v, env);
        let type = v?.k === 'struct' && !v.ctor ? this.types.get(v.type) : null;
        while (type && type.name !== p.name) type = type.parent;
        const isCtor = type || (v?.k === 'variant' && v.name === p.name) || (v?.k === 'struct' && (v.ctor ?? v.type) === p.name);
        if (!isCtor) return false;
        if (!p.args.length) return true;
        // An object that is more than this class starts with the fields of this class.
        const parts = v.k === 'variant' ? v.args : [...v.fields.values()].slice(0, type?.fields.length);
        return p.args.length === parts.length && p.args.every((a, i) => this.matches(a, parts[i], env));
      }
    }
  }
}

/** Whether sending a value takes it away. Values that never change can be shared without anyone noticing. */
export const movesData = (cfg) => applies('sharing', cfg) && cfg.sharing === 'move' && cfg.mutability !== 'pure_immutable';

/** What decides whether a place can get a new value: the variable, or the field where every field says so itself. */
export function heldBy(target, byField) {
  let root = target;
  while (root.object && !(byField && root.type === 'Field')) root = root.object;
  return root;
}
export const fixedField = (name, type, cfg) => `\`${name}\` never changes: \`${type}\` does not mark it with \`${mutableKeyword(cfg)}\``;

/** How to turn one type of number into another, with the function that does it. */
export function conversion(from, to, spell) {
  const [a, b] = [from, to];
  const by = { Int: spell('toInt'), Float: spell('toFloat') };
  // Whichever keeps every digit comes first.
  const target = a === 'Decimal' || b === 'Decimal' ? 'Decimal' : a === 'Float' || b === 'Float' ? 'Float' : 'Int';
  return a === target || b === target ? `${by[target] ?? target}(...)` : `${by[a] ?? a}(...)`;
}

/** What to do about a text next to something else, or about a sign that only adds numbers. */
export function joinHint(op, a, b, cfg) {
  const sign = concatSign(cfg);
  const joins = (t) => ['String', 'List', 'Bytes'].includes(t);
  if (op === '+' && sign !== '+' && (joins(a) || joins(b))) return `. \`+\` only adds numbers: \`${sign}\` joins strings and lists`;
  return (op === '+' || op === '<>') && (a === 'String' || b === 'String') ? '; convert with str(...)' : '';
}

/** Texts are no lists in some languages. */
/** Bytes work like a text does: as a list, or with functions only. */
export const noBytes = (cfg) => { const spell = (at, list) => (inModules(cfg) ? list : at); return `Bytes are no list in ${cfg.name}. \`${convertName(spell('byteAt', 'bytes.at'), cfg.naming)}\` gives the byte at a position, and \`${convertName(spell('bytesToList', 'bytes.toList'), cfg.naming)}\` gives them all`; };
export const noAccess = (cfg) => `a String has no positions in ${cfg.name}. ${cfg.blocks === 'sexpr' ? '(chars text)' : 'chars(text)'} makes a list of its ${cfg.textUnit === 'byte' ? 'bytes' : 'characters'}`;

const always = () => true;
const isData = (v) => Array.isArray(v) || ['struct', 'map', 'tuple', 'file'].includes(v?.k);
const holds = (v, file) => v === file || (Array.isArray(v) ? v : v?.items ?? v?.args ?? (v?.fields instanceof Map ? [...v.fields.values()] : [])).some((x) => holds(x, file));

export const movedMessage = (name, at) => `\`${name}\` was moved on line ${at?.line ?? '?'} and cannot be used here anymore`;

export const externMessage = (name) => `the simulator has no C function called \`${name}\`. It knows ${Object.keys(C_LIBRARY).join(', ')}`;

export function rebindMessage(name, cfg) {
  if (cfg.rebinding === 'block') return `\`${name}\` is bound outside this block. A new binding in here would shadow it, and ${cfg.name} does not allow that, so it needs a name of its own`;
  return cfg.varKeyword === 'none' && cfg.mutability !== 'mutable_default' ? immutableMessage(name, cfg) : `\`${name}\` is already bound here, and ${cfg.name} has no shadowing`;
}

export const stateMessage = (name, cfg) => `state is never reassigned in ${cfg.name}: write \`${endsWithState(cfg) ? { sexpr: `(next :${name} ...)`, braces: `next with { ${name}: ... }` }[cfg.blocks] ?? `next with (${name}: ...)` : cfg.blocks === 'sexpr' ? `(next ${name} ...)` : `next ${name} ${cfg.assignOp} ...`}\``;

export function immutableMessage(name, cfg) {
  if (cfg.mutability === 'pure_immutable') return `cannot reassign \`${name}\`: ${cfg.name} has no mutable bindings`;
  const mut = mutableKeyword(cfg);
  const how = mut === 'var' ? 'var' : [cfg.varKeyword === 'none' ? '' : cfg.varKeyword, mut].filter(Boolean).join(' ');
  return `cannot reassign \`${name}\`: it is immutable. Declare it with \`${how}\``;
}
