import { printComment } from './docs.js';
import { wholeSign } from './schema.js';
import { actorKeyword, callsRegistries, concatSign, constructStyle, mutableKeyword, nullLiteral, recordWord, supervisorWords, traitWord, usesArrows } from './lexer.js';
import { convertName, fieldName, functionName, visibilityModifier } from './naming.js';
import { joined, printLiteral, printNumber, printSource, printTemplate, printText, typed } from './printer.js';
import { versionsOf } from './patterns.js';
import { printBytes, printChar } from './values.js';

const WIDTH = 78;

/**
 * S-expression output goes through an intermediate step that is itself just
 * nested lists: arrays are ( ... ), `vec` is [ ... ], strings are atoms.
 * `keep` says how many items stay on the first line when a list has to break.
 */
const vec = (items, extra = {}) => ({ vec: items, keep: 1, ...extra });
const form = (keep, items, force = false) => Object.assign(items, { keep, force });

export function printSexpr(program, cfg, vis) {
  const p = new SexprPrinter(vis, cfg);
  const forms = p.seq(program.body);
  return `${forms.map((f, i) => {
    const text = format(f, 0);
    const next = forms[i + 1];
    if (!next) return text;
    return text + (!f.module && f.comment || (typeof f !== 'string' && !text.includes('\n') && !format(next, 0).includes('\n') && !next.comment) ? '\n' : '\n\n');
  }).join('')}\n`;
}

export const printSexprType = (type, cfg) => (type ? new SexprPrinter(new Map(), cfg).type(type) : '');

export const printSexprPattern = (p, cfg) => new SexprPrinter(new Map(), cfg).pattern(p);

const mustBreak = (x) => typeof x === 'object' && (x.comment !== undefined || x.force || itemsOf(x).some(mustBreak));
const itemsOf = (x) => x.vec ?? (Array.isArray(x) ? x : []);

function flat(x) {
  if (typeof x === 'string') return x;
  const inner = itemsOf(x).map(flat).join(' ');
  return x.vec ? `[${inner}]` : `(${inner})`;
}

function format(x, col) {
  if (typeof x === 'string') return x;
  if (x.comment !== undefined) return x.comment;
  if (!mustBreak(x) && col + flat(x).length <= WIDTH) return flat(x);

  const items = itemsOf(x);
  const [open, close] = x.vec ? '[]' : '()';
  const step = x.step ?? 1; // binding vectors break into name/value pairs
  let out = open, cur = col + 1;
  const isCall = !x.vec && x.keep === undefined;
  const keep = isCall ? 2 : x.keep ?? 1;
  const hang = isCall ? col + 2 + String(typeof items[0] === 'string' ? items[0] : '').length : x.pairs || (x.vec && !x.arm) ? col + 1 : col + 2;
  items.forEach((item, i) => {
    const sameLine = i > 0 && (i < keep || (x.pairs && i % step !== 0)) && item.comment === undefined;
    if (sameLine) { out += ' '; cur += 1; } else if (i > 0) { out += `\n${' '.repeat(hang)}`; cur = hang; }
    const text = format(item, cur);
    out += text;
    const nl = text.lastIndexOf('\n');
    cur = nl === -1 ? cur + text.length : text.length - nl - 1;
  });
  return out + close;
}

class SexprPrinter {
  /** The name or address an actor is started under. */
  filed(node) { return node.address ? ['as', this.form(node.address)] : node.as ? ['as', this.local(node.as)] : []; }

  constructor(vis, cfg) {
    this.cfg = cfg;
    this.vis = vis;
  }

  name(n) { return this.vis.has(n) ? functionName(n, this.vis.get(n), this.cfg) : convertName(n, this.cfg.naming); }
  local(n) { return convertName(n, this.cfg.naming); }
  member(n) { return fieldName(n, this.vis, this.cfg); }

  type(t) {
    if (t.name === 'Function' && t.args?.length) return `(fn [${t.args.slice(0, -1).map((a) => this.type(a)).join(' ')}]${t.args.at(-1)?.name === 'Unit' ? '' : ` -> ${this.type(t.args.at(-1))}`})`;
    if (this.cfg.generics === 'none' && /^(Ref|Pid|Address)$/.test(t.name) && t.args?.[0]) return t.args[0].name;
    const args = this.cfg.generics === 'none' && t.name !== 'Tuple' ? [] : t.args ?? [];
    const s = args.length ? `(${[t.name, ...args.map((a) => this.type(a))].join(' ')})` : t.name;
    return `${t.borrow ? '&' : ''}${s}${t.nullable ? '?' : ''}`;
  }

  annotated(name, ann) {
    if (!ann) return name;
    return this.cfg.typeSyntax === 'prefix' ? `^${this.type(ann)} ${name}` : `(${name} : ${this.type(ann)})`;
  }

  params(list) { return vec(list.map((p) => (p.name === 'self' ? `${p.borrow ? '&' : ''}self` : p.default ? this.withDefault(p) : this.annotated(this.local(p.name), p.ann)))); }
  withDefault(p) {
    const value = flat(this.form(p.default));
    if (!p.ann) return `(${this.local(p.name)} = ${value})`;
    return this.cfg.typeSyntax === 'prefix' ? `(^${this.type(p.ann)} ${this.local(p.name)} = ${value})` : `(${this.local(p.name)} : ${this.type(p.ann)} = ${value})`;
  }
  generic(name, params) { return params?.length && this.cfg.generics !== 'none' ? `(${[name, ...params.map((p) => (p.bounds.length ? `(${[p.name, ...p.bounds].join(' ')})` : p.name))].join(' ')})` : name; }
  modifiers(vis) { const m = visibilityModifier(vis, this.cfg); return m ? [m] : []; }

  /** A statement list. `let` nests the way Lisp programmers expect; other keywords bind in sequence. */
  seq(body) {
    const nested = this.cfg.varKeyword === 'let' || this.cfg.varKeyword === 'none';
    const out = [];
    for (let i = 0; i < body.length; i++) {
      if (body[i].type !== 'Let' || !nested) { out.push(...(body[i].type === 'Fn' ? this.fns(body[i]) : [this.form(body[i])])); continue; }
      const binds = [];
      for (; body[i]?.type === 'Let'; i++) binds.push(this.target(body[i]), this.form(body[i].value));
      out.push(form(2, ['let', vec(binds, { pairs: true, step: 2, force: binds.length > 2 }), ...this.seq(body.slice(i))], true));
      return out;
    }
    return out;
  }

  /** A single expression slot: several statements get wrapped in (do ...). */
  one(body) {
    const forms = this.seq(body);
    return forms.length === 1 ? forms[0] : form(1, ['do', ...forms], true);
  }

  target(node) {
    const name = node.pattern ? this.pattern(node.pattern) : node.names.length > 1 ? `[${node.names.map((n) => this.local(n)).join(' ')}]` : this.annotated(this.local(node.names[0]), node.ann);
    const mut = node.mutable ? mutableKeyword(this.cfg) : null;
    return mut === 'mut' ? `mut ${name}` : name;
  }

  /** A function, or one form for every version of it below a form with the types. */
  fns(f) {
    const arms = versionsOf(f);
    if (!arms) return [this.fn(f)];
    return [...(typed(f) ? [this.fn({ ...f, body: null })] : []), ...arms.map((a) => {
      const head = [...(typed(f) ? [] : this.modifiers(f.vis)), ...(f.async ? ['async'] : []), this.cfg.fnKeyword, functionName(f.name, f.vis, this.cfg), ...this.version(f, a)];
      return form(head.length, [...head, ...this.seq(a.body)]);
    })];
  }

  version(f, arm) {
    const patterns = [...arm.patterns];
    return [`[${f.params.map((p) => (p.name === 'self' ? `${p.borrow ? '&' : ''}self` : this.pattern(patterns.shift()))).join(' ')}]`, ...this.guard(arm)];
  }

  guard(arm) { return arm.when ? [this.cfg.armGuard, this.form(arm.when)] : []; }

  fn(f, marked = true) {
    const ret = f.ret ? [this.cfg.returnArrow === 'arrow' ? '->' : ':', this.type(f.ret)] : [];
    const head = [...(marked ? this.modifiers(f.vis) : []), ...(f.async ? ['async'] : []), this.cfg.fnKeyword, this.generic(functionName(f.name, f.vis, this.cfg), f.typeParams), this.params(f.params), ...ret];
    return f.body ? form(head.length, [...head, ...this.seq(f.body)], true) : head;
  }

  /** Wraps a labeled loop. */
  labeled(node, loop) { return node.label ? form(2, ['label', this.local(node.label), loop], true) : loop; }

  message(node, operator, word) { return form(2, [this.cfg.messageSyntax === 'operator' ? operator : word, this.form(node.target), this.form(node.message), ...(node.limit ?? node.delay ? [this.form(node.limit ?? node.delay)] : [])]); }

  arms(arms) {
    return arms.map((a) => vec([a.pattern.type === 'PWild' && !a.when && this.cfg.matching === 'switch' ? 'else' : this.pattern(a.pattern), ...this.guard(a), ...this.seq(a.body)], { arm: true, keep: a.when ? 3 : 1 }));
  }

  /** A field with its value or pattern, and once where both are the same word. */
  given(name, value) { return this.cfg.fieldShorthand === 'on' && name === value ? [`:${name}`] : [`:${name}`, value]; }

  /** The fields where a type is declared. */
  fields(list) {
    return vec(list.map((f) => {
      const name = f.vis ? functionName(f.name, f.vis, this.cfg) : this.local(f.name);
      const start = [...(f.vis ? this.modifiers(f.vis) : []), ...(f.mutable ? [mutableKeyword(this.cfg)] : [])].join(' ');
      const text = f.default ? this.withDefault({ ...f, name }) : this.annotated(name, f.ann);
      if (!start) return text;
      return text[0] === '(' ? `(${start} ${text.slice(1)}` : `(${start} ${text})`;
    }));
  }

  /** A list, with whatever stands for the rest of it. */
  restSign(rest) { return this.cfg.listPattern === 'bar' ? ['|', rest] : [`..${rest}`]; }

  pattern(p) {
    if (p.type === 'PList') return `[${[...p.items.map((x) => this.pattern(x)), ...(p.rest ? this.restSign(this.pattern(p.rest)) : [])].join(' ')}]`;
    if (p.type === 'PTuple') return `(values ${p.items.map((x) => this.pattern(x)).join(' ')})`;
    if (p.type === 'PWild') return '_';
    if (p.type === 'POr') return `(or ${p.items.map((x) => this.pattern(x)).join(' ')})`;
    if (p.type === 'PWhole') return `(${wholeSign(this.cfg)} ${this.pattern(p.pattern)} ${this.local(p.name)})`;
    if (p.type === 'PBind') return this.local(p.name);
    if (p.type === 'PLiteral') return printLiteral(p.value);
    if (p.fields) return `(${[p.name, ...p.fields.flatMap((f) => this.given(this.member(f.name), this.pattern(f.pattern))), ...(p.open && this.cfg.fieldRest === 'marked' ? ['..'] : [])].join(' ')})`;
    return p.args.length ? `(${[p.name, ...p.args.map((a) => this.pattern(a))].join(' ')})` : p.name;
  }

  form(node) {
    const { cfg } = this;
    const f = (n) => this.form(n);
    switch (node.type) {
      case 'Comment': return { module: node.module, comment: printComment(node, cfg, { write: (n) => format(f(n), 0), local: (n) => this.local(n) }) };
      case 'Defer': return form(1, ['defer', f(node.value)]);
      case 'Using': return form(2, ['using', vec([this.local(node.name), f(node.value)]), ...this.seq(node.body)], true);
      case 'ExternDecl': return ['extern', ...this.fn({ ...node, body: null }).slice(1)];
      case 'MacroDecl': return form(3, ['defmacro', this.local(node.name), vec(node.params.map((p) => this.local(p))), ...this.seq(node.body)], true);
      case 'MacroCall': return [this.local(node.name), ...node.args.map(f)];
      case 'Comptime': return ['comptime', f(node.value)];
      case 'Fn': return this.fn(node);
      case 'Module': return ['module', node.name];
      case 'Import': {
        const source = printSource(node.ref, cfg);
        if (!node.open && !node.names) return ['import', source];
        return ['import', node.open ? '*' : vec(node.names.map((n) => this.name(n))), 'from', source];
      }
      case 'Test': return form(2, ['test', JSON.stringify(node.name), ...this.seq(node.body)], true);
      case 'TypeDecl': {
        const mods = [...this.modifiers(node.vis), ...(node.opaque ? ['opaque'] : []), ...(node.open ? ['open'] : [])];
        const name = this.generic(node.name, node.typeParams);
        if (node.distinct) return [...mods, 'newtype', name, this.type(node.variants[0].fields[0].ann)];
        if (node.kind === 'adt') {
          const [only] = node.variants;
          if (cfg.dataModel === 'adt' && cfg.productForm === 'short' && node.variants.length === 1 && only.name === node.name) return form(mods.length + 2, [...mods, 'deftype', name, this.fields(only.fields)]);
          return form(mods.length + 2, [...mods, 'deftype', name, ...node.variants.map((v) => (v.fields.length ? [v.name, this.fields(v.fields)] : v.name))], node.variants.some((v) => v.fields.length));
        }
        const head = [...mods, `def${recordWord(cfg)}`, name, ...(node.parent ? ['extends', node.parent] : []), ...(node.traits?.length ? ['implements', ...node.traits] : []), this.fields(node.fields)];
        return form(head.length, [...head, ...(node.methods ?? []).flatMap((m) => this.fns(m))]);
      }
      case 'AliasDecl': return [...this.modifiers(node.vis), 'alias', this.generic(node.name, node.typeParams), this.type(node.to)];
      case 'TraitDecl': return form(this.modifiers(node.vis).length + 2, [...this.modifiers(node.vis), `def${traitWord(cfg)}`, node.name, ...node.methods.map((m) => this.fn(m, false))], true);
      case 'ImplDecl': {
        const head = ['impl', ...(node.trait ? [node.trait, 'for'] : []), this.generic(node.target, node.typeParams)];
        return form(head.length, [...head, ...node.methods.flatMap((m) => this.fns(m))], true);
      }
      case 'ActorDecl': {
        const mods = this.modifiers(node.vis);
        const messages = (node.messages ?? []).map((m) => form(2, ['message', m.name, ...(m.params.length ? [this.params(m.params)] : [])]));
        return form(mods.length + 2, [...mods, 'actor', node.name, ...messages, ...this.seq(node.body)], true);
      }
      case 'ServerDecl': {
        const mods = this.modifiers(node.vis);
        const head = [...mods, actorKeyword(this.cfg), node.name, ...(node.params.length ? [this.params(node.params)] : [])];
        const state = node.state.map((v) => form(2, ['state', this.annotated(this.local(v.name), v.ann), f(v.value)]));
        const handlers = node.handlers.flatMap((m) => {
          const name = [m.kind, ...(m.kind === 'down' ? [] : [m.name])];
          const start = [...name, this.params(m.params), ...(m.ret ? [cfg.returnArrow === 'arrow' ? '->' : ':', this.type(m.ret)] : [])];
          const arms = versionsOf(m);
          if (arms) return [...(typed(m) ? [form(start.length, start)] : []), ...arms.map((a) => { const head = [...name, ...this.version(m, a)]; return form(head.length, [...head, ...this.seq(a.body)], true); })];
          return [form(start.length, [...start, ...this.seq(m.body)], true)];
        });
        return form(head.length, [...head, ...state, ...handlers], true);
      }
      case 'ProtocolDecl': {
        const head = [...this.modifiers(node.vis), 'protocol', node.name];
        return form(head.length, [...head, ...node.messages.map((m) => form(3, [m.kind, m.name, this.params(m.params), ...(m.ret ? [cfg.returnArrow === 'arrow' ? '->' : ':', this.type(m.ret)] : [])]))], true);
      }
      case 'SupervisorDecl': {
        const words = supervisorWords(cfg);
        const say = (word) => convertName(word, cfg.naming);
        const head = [...this.modifiers(node.vis), 'supervisor', node.name, ...(node.params.length ? [this.params(node.params)] : [])];
        const limit = node.limit && form(4, [words.limit, String(node.limit.count), 'per', String(node.limit.per)]);
        const children = node.children.map((c) => form(6, ['child', f(c.value), ...this.filed(c), ...(c.restart === 'permanent' ? [] : [say(words.restarts[c.restart])])]));
        return form(head.length, [...head, form(2, [words.strategy, say(words.strategies[node.strategy])]), ...(limit ? [limit] : []), ...children], true);
      }
      case 'RegistryDecl': return form(2, ['registry', this.annotated(callsRegistries(cfg) ? this.local(node.name) : node.name, node.ann)]);
      case 'Monitor': case 'Link': return form(2, [node.type.toLowerCase(), f(node.value)]);
      case 'Stop': return form(1, ['stop']);
      case 'Next': return form(2, ['next', this.local(node.name), f(node.value)]);
      case 'Finish': return form(node.value ? 2 : 1, [node.value ? 'reply' : 'next', ...(node.value ? [f(node.value)] : []), ...node.changes.flatMap((c) => [`:${this.local(c.name)}`, f(c.value)])]);
      case 'Reply': return form(1, ['reply', f(node.value)]);
      case 'Let': {
        const keyword = node.mutable && mutableKeyword(cfg) === 'var' ? 'var' : cfg.varKeyword;
        return form(2, [keyword, this.target(node), f(node.value)]);
      }
      case 'Assign': return form(2, ['set!', f(node.target), f(node.value)]);
      case 'Return': return node.value ? form(1, ['return', f(node.value)]) : ['return'];
      case 'Break': return node.label ? ['break', this.local(node.label)] : ['break'];
      case 'Guard': return form(2, [node.word, f(node.cond), ...this.seq(node.body)], true);
      case 'Loop': return this.labeled(node, form(cfg.forever === 'loop' ? 1 : 2, [...(cfg.forever === 'loop' ? ['loop'] : ['while', 'true']), ...this.seq(node.body)], true));
      case 'Throw': return form(2, ['throw', f(node.value)]);
      case 'If': {
        if (node.else && !Array.isArray(node.else)) {
          const clauses = [];
          let n = node;
          for (; n && !Array.isArray(n); n = n.else) clauses.push(vec([f(n.cond), ...this.seq(n.then)], { arm: true }));
          if (n) clauses.push(vec(['else', ...this.seq(n)], { arm: true }));
          return form(1, ['cond', ...clauses], true);
        }
        return form(2, ['if', f(node.cond), this.one(node.then), ...(node.else ? [this.one(node.else)] : [])]);
      }
      case 'Match': return form(2, [cfg.matching === 'switch' ? 'case' : 'match', f(node.subject), ...this.arms(node.arms)], true);
      case 'ForIn': return this.labeled(node, form(2, ['for', vec([...(node.index ? [this.local(node.index)] : []), this.local(node.name), f(node.iter)]), ...this.seq(node.body)], true));
      case 'CFor': {
        const from = node.init.value, to = node.cond.right;
        const end = node.cond.op === '<=' ? String(to.value + 1) : f(to);
        const range = from.value === 0 ? [end] : [f(from), end];
        return this.labeled(node, form(2, ['dotimes', vec([this.local(node.init.names[0]), ...range]), ...this.seq(node.body)], true));
      }
      case 'Try': return form(1, ['try', ...this.seq(node.body), form(2, ['catch', this.local(node.name), ...this.seq(node.handler)])], true);
      case 'Receive': return form(1, ['receive', ...this.arms(node.arms), ...(node.after ? [vec(['after', f(node.after.ms), ...this.seq(node.after.body)], { arm: true, keep: 2 })] : [])], true);
      case 'Tell': return this.message(node, '!', 'cast');
      case 'Ask': return this.message(node, '!?', 'call');
      case 'ChanSend': return form(2, [usesArrows(cfg) ? '<-' : 'send', f(node.channel), f(node.value)]);
      case 'ChanRecv': return [usesArrows(cfg) ? '<-' : 'recv', f(node.channel)];
      case 'Range': return [node.inclusive ? '..' : '..<', f(node.from), f(node.to)];
      case 'Collect': return form(2, ['collect', vec([this.local(node.name), f(node.iter)]), f(node.body)]);
      case 'Cond': return form(2, ['if', f(node.cond), f(node.then), f(node.else)]);
      case 'Ident': return this.name(node.name);
      case 'Path': return `${node.module}/${this.name(node.name)}`;
      case 'Num': return printNumber(node.value);
      case 'Str': return printText(node.value, cfg);
      case 'Char': return printChar(node.value.v);
      case 'Bytes': return printBytes(node.value.data);
      case 'Template': return printTemplate(node.parts, cfg, (n) => flat(f(n))) ?? f(joined(node.parts, cfg));
      case 'Map': return ['dict', ...node.entries.flatMap((e) => [f(e.key), f(e.value)])];
      case 'Update': return cfg.update === 'none'
        ? f({ type: 'Construct', name: node.ctor, args: node.fields.map((name) => ({ name, value: node.changes.find((c) => c.name === name)?.value ?? { type: 'Field', object: node.object, name } })) })
        : ['assoc', f(node.object), ...node.changes.flatMap((c) => [`:${this.member(c.name)}`, f(c.value)])];
      case 'Bool': return String(node.value);
      case 'Null': return nullLiteral(cfg);
      case 'List': return vec([...node.items.map(f), ...(node.rest ? this.restSign(flat(f(node.rest))) : [])]);
      case 'Tuple': return ['values', ...node.items.map(f)];
      case 'Call': return [f(node.callee), ...node.args.flatMap((a, i) => (node.names?.[i] ? [`:${this.local(node.names[i])}`, f(a)] : [f(a)]))];
      case 'MethodCall': return [this.name(node.name), f(node.object), ...node.args.map(f)];
      case 'Field': return [`.${this.member(node.name)}`, f(node.object)];
      case 'Index': return ['nth', f(node.object), f(node.index)];
      case 'Construct': return !node.args.length ? node.name : [node.name, ...node.args.flatMap((a) => (constructStyle(cfg) === 'order' ? [f(a.value)] : this.given(this.member(a.name), f(a.value))))];
      case 'Propagate': return ['?', f(node.value)];
      case 'Borrow': return `&${flat(f(node.value))}`;
      case 'Await': return ['await', f(node.value)];
      case 'Spawn': return ['spawn', f(node.value), ...this.filed(node), ...(node.under ? ['under', f(node.under)] : [])];
      case 'Lambda': return form(2, ['fn', vec(node.params.map((p) => this.local(p))), ...(node.body.type === 'Block' ? this.seq(node.body.body) : [f(node.body)])], node.body.type === 'Block');
      case 'Pipe': {
        const stages = [];
        let n = node;
        for (; n.type === 'Pipe'; n = n.left) stages.unshift(f(n.right));
        return form(2, ['|>', f(n), ...stages], stages.length > 1);
      }
      case 'Binary': {
        const args = [];
        const collect = (n) => (n.type === 'Binary' && n.op === node.op && (node.op === '+' || node.op === '<>') ? (collect(n.left), args.push(f(n.right))) : args.push(f(n)));
        collect(node.left);
        args.push(f(node.right));
        return [{ '==': '=', '<>': concatSign(cfg) }[node.op] ?? node.op, ...args];
      }
      default: throw new Error(`Cannot print ${node.type}`);
    }
  }
}
