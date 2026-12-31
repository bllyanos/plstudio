import { isServerLanguage, endsWithState, bytesValue, canUpdate, concatSign, hasDownHandler, hasRegistries, hasSupervisors, isChar, methodsInside, mutableKeyword, nullLiteral, numberValue, recordWord, stringValue, supervisorWords, templateParts, usesArrows } from './lexer.js';
import { canonicalName, convertName } from './naming.js';
import { sayActor, checksMessages, hasPatterns, hasTraits, hasTypes, splitsPatterns, wholeSign } from './schema.js';
import { PLError, foreignWordHint } from './errors.js';
import { eitherOf, joinVersions, namedOnce, patternNames } from './patterns.js';
import { charValue, checkedField, ctorPattern, holeTokens, received } from './parser.js';
import { Bytes } from './values.js';

const BINARY = { '+': '+', '-': '-', '*': '*', '/': '/', '%': '%', '=': '==', '==': '==', '!=': '!=', '<': '<', '>': '>', '<=': '<=', '>=': '>=', '??': '??', and: '&&', or: '||', '&&': '&&', '||': '||' };

/** Step one of any Lisp: turn tokens into nested lists. */
function read(tokens) {
  let pos = 0;
  const adjacent = (a, b) => a && b && a.end === b.start;

  const readOne = () => {
    const t = tokens[pos++];
    if (!t) throw new PLError('unexpected end of file', tokens.at(-1), 'syntax');
    let node;
    if (t.value === '(' || t.value === '[') {
      const close = t.value === '(' ? ')' : ']';
      const items = [];
      while (tokens[pos] && ![')', ']'].includes(tokens[pos].value)) items.push(readOne());
      const end = tokens[pos++];
      if (!end) throw new PLError(`this \`${t.value}\` is never closed`, t, 'syntax');
      if (end.value !== close) throw new PLError(`expected \`${close}\` to match line ${t.line}, found \`${end.value}\``, end, 'syntax');
      node = { list: t.value, items, tok: t, end };
    } else if (t.value === ')' || t.value === ']') throw new PLError(`unmatched \`${t.value}\``, t, 'syntax');
    else if (t.value === '&' && adjacent(t, tokens[pos])) node = { borrow: readOne(), tok: t, end: tokens[pos - 1] };
    else if (t.value === ':' && adjacent(t, tokens[pos]) && tokens[pos].type !== 'punct') { const name = tokens[pos++]; node = { key: name.value, tok: t, end: name }; }
    else if (t.value === '^') { const ann = readOne(); node = { ...readOne(), ann }; }
    else if (t.value === '.' && adjacent(t, tokens[pos])) { const name = tokens[pos++]; node = { atom: `.${name.value}`, field: name.value, tok: t, end: name }; }
    else node = { atom: t.value, tok: t, end: t };
    // `users/name` is a name inside a module, and `Shape/area` a function of a trait.
    const [slash, member] = [tokens[pos], tokens[pos + 1]];
    if (node.atom && (t.type === 'ident' || t.type === 'type') && slash?.value === '/' && adjacent(t, slash) && adjacent(slash, member) && member.type === 'ident') {
      pos += 2;
      node = { member: member.value, of: node, tok: t, end: member };
    }
    const q = tokens[pos];
    if (q?.value === '?' && node.end && adjacent(node.end, q) && t.value !== '?') { pos++; node = { nullable: node, tok: t, end: q }; }
    return node;
  };

  const forms = [];
  while (pos < tokens.length) forms.push(readOne());
  return forms;
}

export function parseSexpr(tokens, cfg) {
  return { type: 'Program', body: new SexprParser(cfg).body(read(tokens)) };
}

class SexprParser {
  constructor(cfg) {
    this.cfg = cfg;
    this.nil = nullLiteral(cfg);
    this.mut = mutableKeyword(cfg);
    this.clauses = cfg.fnClauses === 'clauses';
    this.sign = concatSign(cfg);
  }

  fail(message, node) {
    const word = node?.atom ?? node?.items?.[0]?.atom;
    throw new PLError((node?.tok && word && node.tok.type !== 'keyword' && foreignWordHint(word, this.cfg)) || sayActor(message, this.cfg), node?.tok, 'syntax');
  }

  node(type, form, props) { return { type, ...props, loc: { line: form.tok.line, col: form.tok.col } }; }

  body(forms) { return this.joined(forms.map((f) => this.form(f))); }

  /** The versions of a function become one function. */
  joined(nodes, options) { return this.clauses ? joinVersions(nodes, (message, at) => { throw new PLError(message, at, 'syntax'); }, options) : nodes; }

  /** Takes `when (> n 0)` off the front of what follows a pattern. */
  guard(rest) {
    const word = rest[0]?.atom;
    if (word !== 'when' && word !== 'if') return null;
    const { armGuard, name } = this.cfg;
    if (armGuard === 'none') this.fail(`patterns in ${name} have no guards: test the rest inside`, rest[0]);
    if (word !== armGuard) this.fail(`conditions on a pattern start with \`${armGuard}\` in ${name}`, rest[0]);
    if (!rest[1]) this.fail(`\`${word}\` needs a condition`, rest[0]);
    return this.form(rest.splice(0, 2)[1]);
  }

  need(form, count, usage) {
    if (form.items.length - 1 < count) this.fail(`expected ${usage}`, form);
  }

  symbol(form, what) {
    if (!form || form.atom === undefined || !['ident', 'type', 'keyword'].includes(form.tok.type)) this.fail(`expected ${what}`, form ?? { tok: null });
    return form.atom;
  }

  vector(form, what) {
    if (form?.list !== '[') this.fail(`expected ${what} in [ ]`, form);
    return form.items;
  }

  type(form) {
    if (form.nullable) return { ...this.type(form.nullable), nullable: true };
    if (form.borrow) return { ...this.type(form.borrow), borrow: true };
    if (form.items?.[0]?.atom === 'fn') {
      const [, params, , ret] = form.items;
      return { name: 'Function', args: [...this.vector(params ?? form, 'the parameter types').map((x) => this.type(x)), ret ? this.type(ret) : this.cfg.returnArrow === 'none' ? null : { name: 'Unit', args: [] }] };
    }
    if (form.list === '(') return { name: this.symbol(form.items[0], 'a type'), args: form.items.slice(1).map((x) => this.type(x)) };
    return { name: this.symbol(form, 'a type'), args: [] };
  }

  /** `x`, `(x : Int)` or `^Int x` */
  annotated(form) {
    if (form.list === '(' && form.items[1]?.atom === ':') return { name: this.symbol(form.items[0], 'a name'), ann: this.type(form.items[2] ?? form) };
    return { name: this.symbol(form, 'a name'), ann: form.ann ? this.type(form.ann) : null };
  }

  /** `first`, or `(first T (U Ord))` with type parameters. */
  generic(form, what) {
    if (form?.list !== '(') return { name: this.symbol(form, what) };
    const [name, ...params] = form.items;
    const { cfg } = this;
    if (cfg.generics === 'none' || !hasTypes(cfg)) this.fail(`${cfg.name} has no generics`, form);
    return {
      name: this.symbol(name, what),
      typeParams: params.map((p) => {
        const bounds = (p.items ?? []).slice(1).map((b) => this.symbol(b, 'what the type has to do, like Ord'));
        if (bounds.length && cfg.bounds !== 'named') this.fail(`generic code in ${cfg.name} ${cfg.bounds === 'late' ? 'is checked for every type it is used with, so it needs no bounds' : 'asks for nothing: take the functions it needs as parameters'}`, p);
        return { name: this.symbol(p.items?.[0] ?? p, 'a type parameter'), bounds };
      }),
    };
  }

  params(form, patterns = false) {
    return this.vector(form, 'parameters').map((p) => {
      const loc = { line: p.tok.line, col: p.tok.col };
      const named = p.ann || p.borrow || p.items?.some((x, i) => i > 0 && (x.atom === ':' || x.atom === '=')) || (p.atom && /^(?!(?:true|false|_)$)[\p{Ll}_]/u.test(p.atom) && p.atom !== this.nil);
      if (patterns && this.clauses && !named) return { pattern: this.pattern(p), loc };
      const equals = p.items?.findIndex((x) => x.atom === '=') ?? -1;
      if (equals > 0) {
        if (this.cfg.callStyle !== 'named') this.fail(`parameters in ${this.cfg.name} have no default values`, p);
        const target = equals === 1 ? p.items[0] : { ...p, items: p.items.slice(0, equals) };
        return { ...this.annotated(target), default: this.form(p.items[equals + 1] ?? p) };
      }
      const inner = p.borrow ?? p;
      return inner.atom === 'self' ? { name: 'self', ann: null, borrow: Boolean(p.borrow) } : { ...this.annotated(p), ...(patterns && { loc }) };
    });
  }

  /** `(x : Int = 0)`, with `pub` or `mut` in front where fields have those. */
  fields(form) {
    return this.vector(form, 'fields').map((p) => {
      let vis = null, mutable = false;
      const items = [...(p.items ?? [])];
      for (; items[0]?.tok?.type === 'keyword' && ['pub', 'public', 'private', this.mut].includes(items[0].atom); items.shift()) {
        if (items[0].atom === this.mut) mutable = true;
        else vis = items[0].atom === 'private' ? 'priv' : 'pub';
      }
      const rest = vis || mutable ? (items.length === 1 ? items[0] : { ...p, items }) : p;
      const equals = rest.items?.findIndex((x) => x.atom === '=') ?? -1;
      const target = equals === 1 ? rest.items[0] : equals > 1 ? { ...rest, items: rest.items.slice(0, equals) } : rest;
      return checkedField({ ...this.annotated(target), vis, mutable, ...(equals > 0 && { default: this.form(rest.items[equals + 1] ?? p) }) }, this.cfg, (message) => this.fail(message, p));
    });
  }

  target(form) {
    if (form.list === '(' && (/^\p{Lu}/u.test(form.items[0]?.atom ?? '') || (form.items[0]?.atom === 'or' && form.items[1]?.items))) {
      if (!hasPatterns(this.cfg)) this.fail(`${this.cfg.name} has no patterns. Read the fields one by one`, form);
      const pattern = this.pattern(form);
      namedOnce([pattern], (message, at) => { throw new PLError(message, at, 'syntax'); });
      return { names: patternNames(pattern), ann: null, pattern };
    }
    if (form.list === '[') return { names: form.items.map((x) => this.symbol(x, 'a name')), ann: null };
    const { name, ann } = this.annotated(form);
    return { names: [name], ann };
  }

  fn(form, items, { vis = null, async: isAsync = false } = {}) {
    const [, nameForm, paramForm, ...rest] = items;
    const generic = this.generic(nameForm, 'a function name');
    const params = this.params(paramForm ?? form, true);
    let ret = null;
    if (rest[0]?.atom === '->' || rest[0]?.atom === ':') { ret = this.type(rest[1] ?? form); rest.splice(0, 2); }
    const when = this.clauses ? this.guard(rest) : null;
    return this.node('Fn', form, { ...generic, vis, async: isAsync, params, ret, ...(when && { when }), body: rest.length ? this.body(rest) : null });
  }

  arms(forms, inReceive = false) {
    return forms.map((f) => {
      let [pattern, ...body] = this.vector(f, 'a branch');
      if (inReceive && pattern?.atom === 'after' && body.length > 1) {
        const [ms, ...late] = body;
        return { pattern: { type: 'PAfter', ms: this.form(ms) }, body: this.body(late) };
      }
      const read = pattern && this.pattern(pattern);
      if (read) namedOnce([read], (message, at) => { throw new PLError(message, at, 'syntax'); });
      const when = this.guard(body);
      if (!pattern || !body.length) this.fail('a branch needs a pattern and a result', f);
      return { pattern: read, ...(when && { when }), body: this.body(body) };
    });
  }

  pattern(form) { return { ...this.anyPattern(form), loc: { line: form.tok.line, col: form.tok.col } }; }

  anyPattern(form) {
    if (form.list === '[') {
      const at = form.items.findIndex((x) => x.atom === '|' || x.atom === '..');
      if (at === -1) return { type: 'PList', items: form.items.map((x) => this.pattern(x)), rest: null };
      this.restOf(form, at);
      const rest = form.items[at + 1];
      return { type: 'PList', items: form.items.slice(0, at).map((x) => this.pattern(x)), rest: rest ? this.pattern(rest) : { type: 'PWild' } };
    }
    if (form.items?.[0]?.atom === 'values') return { type: 'PTuple', items: form.items.slice(1).map((x) => this.pattern(x)) };
    if (form.list) {
      const [head, ...args] = form.items;
      if (['as', '='].includes(head?.atom)) return this.whole(form, head, args);
      if (head?.atom === 'or') return this.either(form, args);
      return this.ctor(this.symbol(head, 'a constructor'), args, form);
    }
    const { type } = form.tok;
    if (type === 'number') return { type: 'PLiteral', value: numberValue(form.tok) };
    if (type === 'bytes') return { type: 'PLiteral', value: new Bytes(bytesValue(form.tok)) };
    if (type === 'string') return { type: 'PLiteral', value: isChar(form.tok, this.cfg) ? charValue(form.tok, this.cfg) : stringValue(form.tok) };
    if (form.atom === '_' || form.atom === 'else') return { type: 'PWild' };
    if (form.atom === 'true' || form.atom === 'false') return { type: 'PLiteral', value: form.atom === 'true' };
    if (form.atom === 'None') return { type: 'PCtor', name: 'None', args: [] };
    if (form.atom === this.nil) return { type: 'PLiteral', value: null };
    const name = this.symbol(form, 'a pattern');
    return /^\p{Lu}/u.test(name) ? { type: 'PCtor', name, args: [] } : { type: 'PBind', name };
  }

  /** `(or 1 2)`: one of several patterns. */
  either(form, args) {
    if (!splitsPatterns(this.cfg)) this.fail(`patterns in ${this.cfg.name} have no \`or\`: write a branch for each`, form);
    if (args.length < 2) this.fail('`or` takes at least two patterns', form);
    return eitherOf(args.map((a) => this.pattern(a)), (message, at) => { throw new PLError(message, at, 'syntax'); });
  }

  /** `(as (Circle r) shape)`: a name for the whole value. */
  whole(form, head, args) {
    const sign = wholeSign(this.cfg);
    if (head.atom !== sign) this.fail(sign ? `a name for the whole value looks like \`(${sign} pattern name)\` in ${this.cfg.name}` : `patterns in ${this.cfg.name} have no name for the whole value`, head);
    if (args.length !== 2) this.fail(`\`${sign}\` takes a pattern and a name`, form);
    const pattern = this.pattern(args[0]);
    if (pattern.type === 'PWild' || pattern.type === 'PBind') this.fail('this stands for the whole value already, so one name is enough', args[0]);
    const name = this.symbol(args[1], 'a name for the whole value');
    if (name === '_' || /^\p{Lu}/u.test(name)) this.fail('expected a name for the whole value', args[1]);
    return { type: 'PWhole', pattern, name, nameLoc: { line: args[1].tok.line, col: args[1].tok.col } };
  }

  /** `(Point a b)` or `(Point :x a :y)`. `..` stands for the fields that are left out. */
  ctor(name, args, form) {
    const { cfg } = this;
    const parts = [];
    let open = false;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a.atom === '..') {
        if (cfg.construct === 'order') this.fail(`fields are destructured in order in ${cfg.name}: write \`_\` for each one that does not matter, or only the name`, a);
        if (cfg.fieldRest !== 'marked') this.fail(`patterns in ${cfg.name} simply leave out the other fields`, a);
        if (i < args.length - 1) this.fail('`..` comes last', a);
        open = true;
      } else if (a.key) {
        const next = args[i + 1];
        const short = !next || next.key || next.atom === '..';
        if (short) this.shorthand(a);
        parts.push({ name: a.key, pattern: short ? { type: 'PBind', name: a.key, loc: { line: a.tok.line, col: a.tok.col } } : this.pattern(args[++i]) });
      } else parts.push({ pattern: this.pattern(a) });
    }
    return ctorPattern(name, parts, open, (message) => this.fail(message, form));
  }

  /** A field and a variable with the same name can be one word in some languages. */
  shorthand(form) { if (this.cfg.fieldShorthand !== 'on' || this.cfg.construct === 'order') this.fail(`write the field and its value: \`:${form.key} ${form.key}\``, form); }

  /** Checks the sign before the rest of a list, and that one thing follows it. */
  restOf(form, at) {
    const { listPattern, name } = this.cfg;
    const looks = listPattern === 'bar' ? '[first | rest]' : '[first ..rest]';
    if ((form.items[at].atom === '|') !== (listPattern === 'bar')) this.fail(`a list with a rest looks like \`${looks}\` in ${name}`, form.items[at]);
    if (form.items.length > at + 2 || (listPattern === 'bar' && form.items.length < at + 2)) this.fail(`the rest is one list at the end, like \`${looks}\``, form.items[at]);
  }

  form(form) {
    if (form.borrow) {
      if (this.cfg.memory !== 'ownership') this.fail('`&` borrows only exist with ownership-based memory', form);
      return this.node('Borrow', form, { value: this.form(form.borrow) });
    }
    if (form.nullable) this.fail('`?` only follows types', form);
    if (form.key) this.fail(`:${form.key} names an argument, so it needs a call around it`, form);
    if (form.member) return this.node('Field', form, { object: this.form(form.of), name: form.member });
    if (form.list === '[') {
      const at = form.items.findIndex((x) => x.atom === '|' || x.atom === '..');
      if (at === -1) return this.node('List', form, { items: this.body(form.items) });
      this.restOf(form, at);
      return this.node('List', form, { items: this.body(form.items.slice(0, at)), rest: this.form(form.items[at + 1] ?? form.items[at]) });
    }
    if (form.list) return this.list(form);

    const { tok, atom } = form;
    if (tok.type === 'number') return this.node('Num', form, { value: numberValue(tok) });
    if (tok.type === 'string') return isChar(tok, this.cfg) ? this.node('Char', form, { value: charValue(tok, this.cfg) }) : this.text(form);
    if (tok.type === 'bytes') return this.node('Bytes', form, { value: new Bytes(bytesValue(tok)) });
    if (atom === 'true' || atom === 'false') return this.node('Bool', form, { value: atom === 'true' });
    if (atom === this.nil) return this.node('Null', form, {});
    if (tok.type === 'ident' || tok.type === 'type' || atom === 'self') return this.node('Ident', form, { name: atom });
    return this.fail(`unexpected \`${atom}\``, form);
  }

  /** A text, with the values that are written inside it. */
  text(form) {
    const parts = templateParts(form.tok, this.cfg);
    if (!parts) return this.node('Str', form, { value: stringValue(form.tok) });
    return this.node('Template', form, {
      parts: parts.map((p) => {
        if (p.text !== undefined) return this.node('Str', form, { value: p.text });
        const inner = read(holeTokens(p, this.cfg, form.tok));
        if (inner.length !== 1) this.fail('one value fits in here', inner[1]);
        return this.form(inner[0]);
      }),
    });
  }

  /** `:price 5 :name "tea"` */
  named(form, args) {
    const out = [];
    for (let i = 0; i < args.length; i++) {
      const [at, next] = [args[i], args[i + 1]];
      if (!at.key) this.fail('write names in pairs, like :price 5', at);
      const short = !next || next.key;
      if (short) this.shorthand(at);
      else i++;
      out.push({ name: at.key, value: short ? this.node('Ident', at, { name: at.key }) : this.form(next) });
    }
    return out;
  }

  list(form) {
    const { items } = form;
    const [head, ...args] = items;
    const { cfg } = this;
    if (!head) this.fail('an empty list has nothing to call', form);
    if (head.field) { this.need(form, 1, `(${head.atom} value)`); return this.node('Field', form, { object: this.form(args[0]), name: head.field }); }
    if (head.atom === undefined) return this.node('Call', form, { callee: this.form(head), args: this.body(args) });

    const h = head.atom;
    const isKeyword = head.tok.type === 'keyword';
    if (isKeyword) {
      if (['pub', 'public', 'private', 'async', 'opaque', 'open'].includes(h)) return this.modified(form);
      if (h === 'let' && args[0]?.list === '[') return this.let(form, args);
      // `def` can bind values and functions at once; only a function has a name, parameters and a body.
      // A line with nothing but types is told apart from a list by the types in it.
      const onlyTypes = this.clauses && args.length === 2 && args[1].list === '[' && args[1].items.some((x) => x.ann || x.items?.[1]?.atom === ':');
      const bindsValue = h === cfg.varKeyword && !onlyTypes && (args.length === 2 || args[0]?.atom === this.mut);
      if (h === cfg.fnKeyword && !bindsValue && (args[0]?.atom !== undefined || (args[1]?.list === '[' && args[0]?.list === '(' && args[0].items[1]?.atom !== ':'))) return this.fn(form, items);
      if (h === cfg.varKeyword || h === 'let' || h === this.mut) return this.binding(form, args, h === this.mut);
      if (h === 'fn') {
        this.need(form, 2, '(fn [params] body)');
        const body = this.body(args.slice(1));
        return this.node('Lambda', form, { params: this.params(args[0]).map((p) => p.name), body: body.length === 1 ? body[0] : this.node('Block', form, { body }) });
      }
      const special = this.special(h, form, args);
      if (special) return special;
    }

    if (h === '?') {
      if (cfg.errors !== 'result') this.fail('`?` propagation needs Result-based errors', form);
      this.need(form, 1, '(? value)');
      return this.node('Propagate', form, { value: this.form(args[0]) });
    }
    if (h === '|>') {
      if (cfg.pipeOp !== 'enabled') this.fail(`${cfg.name} has no pipeline operator; nest the calls instead`, form);
      this.need(form, 1, '(|> value steps...)');
      return args.slice(1).reduce((left, step) => this.node('Pipe', step, { left, right: this.form(step) }), this.form(args[0]));
    }
    if (h === '..' || h === '..<') {
      if (h !== { inclusive: '..', exclusive: '..<' }[cfg.rangeSyntax]) this.fail(`ranges in ${cfg.name} look like \`${{ inclusive: '(.. 1 3)', exclusive: '(..< 1 4)', call: '(range 1 4)' }[cfg.rangeSyntax]}\``, form);
      this.need(form, 2, `(${h} from to)`);
      return this.node('Range', form, { inclusive: h === '..', from: this.form(args[0]), to: this.form(args[1]) });
    }
    if (h === 'dict' && args.length % 2 === 0) {
      return this.node('Map', form, { entries: args.flatMap((a, i) => (i % 2 ? [] : [{ key: this.form(a), value: this.form(args[i + 1]) }])) });
    }
    if (h === 'assoc' && canUpdate(cfg) && cfg.update !== 'none') {
      this.need(form, 3, '(assoc value :field new)');
      return this.node('Update', form, { object: this.form(args[0]), changes: this.named(form, args.slice(1)) });
    }
    if (cfg.concurrency === 'actors' && (args.length === 2 || args.length === 3)) {
      const kind = { '!': 'Tell', cast: 'Tell', '!?': 'Ask', call: 'Ask' }[h];
      const wants = (cfg.messageSyntax === 'operator') === h.startsWith('!');
      if (kind && !wants) this.fail(`messages in ${cfg.name} are sent with \`${cfg.messageSyntax === 'operator' ? '(! actor (Message))' : '(cast actor (Message))'}\``, form);
      if (kind === 'Ask' && args[2] && cfg.askTimeout !== 'limit') this.fail(`calls in ${cfg.name} wait as long as it takes`, args[2]);
      if (kind) return this.node(kind, form, { target: this.form(args[0]), message: this.form(args[1]), ...(args[2] && { [kind === 'Ask' ? 'limit' : 'delay']: this.form(args[2]) }) });
    }
    if (cfg.concurrency === 'csp_channels' && !usesArrows(cfg)) {
      if (h === '<-') this.fail(`channels in ${cfg.name} use \`(send channel value)\` and \`(recv channel)\``, form);
      if (h === 'recv' && args.length === 1) return this.node('ChanRecv', form, { channel: this.form(args[0]) });
      if (h === 'send' && args.length === 2) return this.node('ChanSend', form, { channel: this.form(args[0]), value: this.form(args[1]) });
    }
    if (h === '<-') {
      this.need(form, 1, '(<- channel) or (<- channel value)');
      const channel = this.form(args[0]);
      return args.length === 1 ? this.node('ChanRecv', form, { channel }) : this.node('ChanSend', form, { channel, value: this.form(args[1]) });
    }
    if (h === '!' || h === 'not') {
      this.need(form, 1, '(not value)');
      return this.node('Unary', form, { op: '!', value: this.form(args[0]) });
    }
    if (h === this.sign && h !== '+') {
      this.need(form, 2, `(${h} a b)`);
      return this.body(args).reduce((left, right) => this.node('Binary', form, { op: '<>', left, right }));
    }
    if (Object.hasOwn(BINARY, h) && head.tok.type !== 'ident') {
      this.need(form, 1, `(${h} a b)`);
      if (args.length === 1 && h === '-') return this.node('Unary', form, { op: '-', value: this.form(args[0]) });
      this.need(form, 2, `(${h} a b)`);
      if (h === '??' && cfg.nullSafety !== 'nullable') this.fail('`??` needs nullable types (T?)', form);
      const operands = this.body(args);
      return operands.slice(1).reduce((left, right) => this.node('Binary', form, { op: BINARY[h], left, right }), operands[0]);
    }
    if (h === 'nth' && args.length === 2) return this.node('Index', form, { object: this.form(args[0]), index: this.form(args[1]) });
    if (args.some((a) => a.key)) {
      const first = args.findIndex((a) => a.key);
      return this.node('Construct', form, { name: h, args: [...this.body(args.slice(0, first)).map((value) => ({ value })), ...this.named(form, args.slice(first))] });
    }
    const callee = this.form(head);
    return this.node('Call', form, { callee, args: this.body(args) });
  }

  modified(form) {
    let vis = null, isAsync = false, i = 0;
    const marks = {};
    for (; ['pub', 'public', 'private', 'async', 'opaque', 'open'].includes(form.items[i]?.atom) && form.items[i].tok.type === 'keyword'; i++) {
      if (form.items[i].atom === 'async') isAsync = true;
      else if (form.items[i].atom[0] === 'o') marks[form.items[i].atom] = true;
      else vis = form.items[i].atom === 'private' ? 'priv' : 'pub';
    }
    const rest = form.items.slice(i);
    if (rest[0]?.atom === this.cfg.fnKeyword) return this.fn(form, rest, { vis, async: isAsync });
    const decl = rest[0]?.atom && !isAsync && this.special(rest[0].atom, form, rest.slice(1));
    if (!decl || !/Decl$/.test(decl.type)) this.fail('expected a declaration after the modifier', rest[0] ?? form);
    return { ...decl, vis, ...marks };
  }

  binding(form, args, mutable = false) {
    if (args[0]?.atom === this.mut && args.length === 3) return this.binding(form, args.slice(1), true);
    if (args.length !== 2) this.fail('a binding needs a name and a value', form);
    return this.node('Let', form, { ...this.target(args[0]), mutable, value: this.form(args[1]) });
  }

  let(form, args) {
    const items = this.vector(args[0], 'bindings');
    const body = [];
    for (let i = 0; i < items.length; i += 2) {
      let mutable = false;
      if (this.mut === 'mut' && items[i].atom === 'mut') { mutable = true; i++; }
      if (!items[i + 1]) this.fail('a binding needs a name and a value', items[i] ?? args[0]);
      body.push(this.node('Let', items[i], { ...this.target(items[i]), mutable, value: this.form(items[i + 1]) }));
    }
    return this.node('Block', form, { body: [...body, ...this.body(args.slice(1))] });
  }

  special(h, form, args) {
    switch (h) {
      case 'do': return this.node('Block', form, { body: this.body(args) });
      case 'import': return this.import(form, args);
      case 'module': this.need(form, 1, '(module name)'); return this.node('Module', form, { name: this.symbol(args[0], 'a module name') });
      case 'test':
        if (args[0]?.tok?.type !== 'string') this.fail('a test needs a description in quotes', form);
        return this.node('Test', form, { name: stringValue(args[0].tok), body: this.body(args.slice(1)) });
      case 'set!': this.need(form, 2, '(set! name value)'); return this.node('Assign', form, { target: this.form(args[0]), value: this.form(args[1]) });
      case 'if':
        if (args.length < 2 || args.length > 3) this.fail('expected (if test then else)', form);
        return this.node('If', form, { cond: this.form(args[0]), then: this.unwrap(args[1]), else: args[2] ? this.unwrap(args[2]) : null });
      case 'cond': return this.cond(form, args);
      case 'match': case 'case':
        this.need(form, 2, `(${h} value [pattern result] ...)`);
        return this.node('Match', form, { subject: this.form(args[0]), arms: this.arms(args.slice(1)) });
      case 'for': {
        const parts = this.vector(args[0], 'a name and a collection');
        if (parts.length < 2 || parts.length > 3) this.fail('expected (for [name collection] ...)', form);
        const [index, name, iter] = parts.length === 3 ? parts : [null, ...parts];
        return this.node('ForIn', form, { ...(index && { index: this.symbol(index, 'a loop variable') }), name: this.symbol(name, 'a loop variable'), iter: this.form(iter), body: this.body(args.slice(1)) });
      }
      case 'dotimes': {
        const [name, a, b] = this.vector(args[0], 'a name and a count');
        if (!a) this.fail('expected (dotimes [name count] ...)', form);
        const range = this.node('Range', a, { inclusive: false, from: b ? this.form(a) : this.node('Num', a, { value: 0 }), to: this.form(b ?? a) });
        return this.node('ForIn', form, { name: this.symbol(name, 'a loop variable'), iter: range, body: this.body(args.slice(1)) });
      }
      case 'while': this.need(form, 1, '(while test ...)'); return this.node('While', form, { cond: this.form(args[0]), body: this.body(args.slice(1)) });
      case 'break': case 'continue': return this.node(h === 'break' ? 'Break' : 'Continue', form, args[0] ? { label: this.symbol(args[0], 'a loop label') } : {});
      case 'loop': return this.node('While', form, { cond: this.node('Bool', form, { value: true }), body: this.body(args) });
      case 'label': this.need(form, 2, '(label name (for ...))'); return { ...this.form(args[1]), label: this.symbol(args[0], 'a label') };
      case 'guard': case 'unless': this.need(form, 2, `(${h} condition ...)`); return this.node('Guard', form, { word: h, cond: this.form(args[0]), body: this.body(args.slice(1)) });
      case 'collect': {
        this.need(form, 2, '(collect [name items] value)');
        const [name, iter, cond] = this.vector(args[0], 'a name and a collection');
        if (!iter) this.fail('expected (collect [name items] value)', form);
        return this.node('Collect', form, { name: this.symbol(name, 'a name for each item'), iter: this.form(iter), ...(cond && { cond: this.form(cond) }), body: this.form(args[1]) });
      }
      case 'extern': {
        const { body, async: _, ...signature } = this.fn(form, args);
        return { ...signature, type: 'ExternDecl' };
      }
      case 'defmacro': this.need(form, 3, '(defmacro name [params] body)'); return this.node('MacroDecl', form, { name: this.symbol(args[0], 'a macro name'), params: this.params(args[1]).map((p) => p.name), body: this.body(args.slice(2)) });
      case 'comptime': this.need(form, 1, '(comptime value)'); return this.node('Comptime', form, { value: this.form(args[0]) });
      case 'defer': this.need(form, 1, '(defer (close file))'); return this.node('Defer', form, { value: this.form(args[0]) });
      case 'using': {
        const [name, value] = this.vector(args[0] ?? form, 'a name and what is opened');
        if (!value) this.fail('expected (using [name (open path)] ...)', form);
        return this.node('Using', form, { name: this.symbol(name, 'a name for what is opened'), value: this.form(value), body: this.body(args.slice(1)) });
      }
      case 'server': return this.server(form, args);
      case 'supervisor': return this.supervisor(form, args);
      case 'protocol': return this.protocol(form, args);
      case 'registry': this.need(form, 1, '(registry name)'); return this.node('RegistryDecl', form, checksMessages(this.cfg) ? this.annotated(args[0]) : { name: this.symbol(args[0], 'a registry name') });
      case 'monitor': case 'link': this.need(form, 1, `(${h} actor)`); return this.node(h === 'link' ? 'Link' : 'Monitor', form, { value: this.form(args[0]) });
      case 'stop': return this.node('Stop', form);
      case 'next': if (endsWithState(this.cfg)) { this.need(form, 2, '(next :state value)'); return this.node('Finish', form, { value: null, changes: this.named(form, args) }); }
        this.need(form, 2, '(next state value)'); return this.node('Next', form, { name: this.symbol(args[0], 'a state name'), value: this.form(args[1]) });
      case 'reply': if (endsWithState(this.cfg)) { this.need(form, 3, '(reply value :state value)'); return this.node('Finish', form, { value: this.form(args[0]), changes: this.named(form, args.slice(1)) }); }
        this.need(form, 1, '(reply value)'); return this.node('Reply', form, { value: this.form(args[0]) });
      case 'return': return this.node('Return', form, { value: args[0] ? this.form(args[0]) : null });
      case 'values': return this.node('Tuple', form, { items: this.body(args) });
      case 'throw': this.need(form, 1, '(throw error)'); return this.node('Throw', form, { value: this.form(args[0]) });
      case 'try': {
        const handler = args.at(-1);
        if (handler?.items?.[0]?.atom !== 'catch') this.fail('`try` must end with (catch name ...)', form);
        return this.node('Try', form, { body: this.body(args.slice(0, -1)), name: this.symbol(handler.items[1], 'a name for the error'), handler: this.body(handler.items.slice(2)) });
      }
      case 'await': this.need(form, 1, '(await future)'); return this.node('Await', form, { value: this.form(args[0]) });
      case 'spawn': {
        this.need(form, 1, '(spawn (call ...))');
        const props = this.filed(args.slice(1), this.cfg.actorAddress === 'name');
        if (props.rest[0]?.atom === 'under' && hasSupervisors(this.cfg)) props.under = this.form(props.rest[1] ?? form);
        const { rest: _, ...named } = props;
        return this.node('Spawn', form, { value: this.form(args[0]), ...named });
      }
      case 'receive': return this.node('Receive', form, received(this.arms(args, true)));
      case 'actor': {
        if (isServerLanguage(this.cfg)) return this.server(form, args);
        const [name, ...rest] = args;
        const messages = [];
        while (rest[0]?.items?.[0]?.atom === 'message' && rest[0].items[0].tok.type === 'keyword') {
          const item = rest.shift();
          const [, message, params] = item.items;
          messages.push({ name: this.symbol(message, 'a message name'), params: params ? this.params(params) : [], loc: { line: item.tok.line, col: item.tok.col } });
        }
        return this.node('ActorDecl', form, { name: this.symbol(name, 'an actor name'), vis: null, messages, body: this.body(rest) });
      }
      case 'defstruct': case 'defclass': return this.record(h, form, args);
      case 'deftype': {
        const generic = this.generic(args[0], 'a type name');
        const { name } = generic;
        const { dataModel, productForm } = this.cfg;
        const record = recordWord(this.cfg);
        const short = dataModel === 'adt' && productForm === 'short' && args[1]?.list === '[';
        const variants = short ? [{ name, fields: this.fields(args[1]) }]
          : args.slice(1).map((v) => (v.list ? { name: this.symbol(v.items[0], 'a variant'), fields: v.items[1] ? this.fields(v.items[1]) : [] } : { name: this.symbol(v, 'a variant'), fields: [] }));
        if (!variants.length) this.fail('expected (deftype Name (Shape [fields]) ...)', form);
        if (!short && variants.length === 1 && variants[0].name === name && !(dataModel === 'adt' && productForm === 'variant')) this.fail(`\`${name}\` has only one variant: write \`(${record ? `def${record}` : 'deftype'} ${name} [...])\``, form);
        return this.node('TypeDecl', form, { kind: 'adt', ...generic, vis: null, variants });
      }
      case 'alias': case 'newtype': {
        this.need(form, 2, `(${h} Name Type)`);
        const generic = this.generic(args[0], 'a type name');
        const to = this.type(args[1]);
        return h === 'alias' ? this.node('AliasDecl', form, { ...generic, vis: null, to })
          : this.node('TypeDecl', form, { kind: 'adt', distinct: true, ...generic, vis: null, variants: [{ name: generic.name, fields: [{ name: 'value', ann: to }] }] });
      }
      case 'deftrait': case 'definterface': return this.node('TraitDecl', form, { name: this.symbol(args[0], h === 'deftrait' ? 'a trait name' : 'an interface name'), vis: null, methods: args.slice(1).map((m) => this.fn(m, m.items ?? this.fail('expected a signature', m))) });
      case 'impl': {
        const withTrait = args[1]?.atom === 'for';
        const methods = this.joined(args.slice(withTrait ? 3 : 1).map((m) => this.form(m)), { counts: false });
        const { name: target, ...of } = hasTraits(this.cfg) ? this.generic(args[withTrait ? 2 : 0], 'a type name') : { name: this.symbol(args[withTrait ? 2 : 0], 'a type name') };
        return this.node('ImplDecl', form, { trait: withTrait ? args[0].atom : null, target, ...of, methods });
      }
      default: return null;
    }
  }

  protocol(form, args) {
    const kinds = this.cfg.handlers === 'split' ? ['call', 'cast'] : ['on'];
    const messages = args.slice(1).map((item) => {
      const kind = item.items?.[0]?.atom;
      if (!kinds.includes(kind)) this.fail(`a protocol lists messages with ${kinds.map((k) => `(${k} ...)`).join(' or ')}`, item);
      const { name, params, ret, body } = this.fn(item, item.items, { signatureOnly: true });
      if (body?.length) this.fail('a protocol only names its messages. What happens stands in the server', item);
      return { kind, name, params, ret, loc: { line: item.tok.line, col: item.tok.col } };
    });
    return this.node('ProtocolDecl', form, { name: this.symbol(args[0], 'a protocol name'), vis: null, messages });
  }

  server(form, args) {
    const [name, ...rest] = args;
    const params = rest[0]?.list === '[' ? this.params(rest.shift()) : [];
    const state = [], handlers = [];
    for (const item of rest) {
      const [kind, ...parts] = item.items ?? [];
      if (kind?.atom === 'state') {
        this.need(item, 2, '(state name value)');
        state.push({ ...this.annotated(parts[0]), value: this.form(parts[1]), loc: { line: item.tok.line, col: item.tok.col } });
      } else if (kind?.tok.type === 'keyword' && ['on', 'call', 'cast'].includes(kind.atom)) {
        const { params: inputs, ret, when, body, name: message } = this.fn(item, item.items);
        if (message === 'Down' && hasDownHandler(this.cfg)) this.fail(`${this.cfg.name} takes this news in its own handler: (down [who reason] ...)`, item);
        handlers.push(this.node('Handler', item, { kind: kind.atom, name: message, params: inputs, ret, ...(when && { when }), body: body ?? (this.clauses ? null : []) }));
      } else if (kind?.tok?.type === 'keyword' && kind.atom === 'down') {
        const body = parts.slice(1);
        const when = this.clauses ? this.guard(body) : null;
        handlers.push(this.node('Handler', item, { kind: 'down', name: 'Down', params: this.params(parts[0] ?? item, true), ret: null, ...(when && { when }), body: this.body(body) }));
      } else this.fail(`a server holds (state ...) and ${this.cfg.handlers === 'split' ? '(call ...) or (cast ...)' : '(on ...)'} handlers`, item);
    }
    return this.node('ServerDecl', form, { name: this.symbol(name, 'a server name'), vis: null, params, state, handlers: this.joined(handlers, { empty: true }) });
  }

  /** `as name` or `as "name@registry"` after a call, and what is left. */
  filed([word, value, ...rest], byName) {
    if (word?.atom !== 'as' || !(byName || hasRegistries(this.cfg))) return { rest: word ? [word, ...(value ? [value] : []), ...rest] : [] };
    return { ...(hasRegistries(this.cfg) ? { address: this.form(value ?? word) } : { as: this.symbol(value ?? word, 'a name for the actor') }), rest };
  }

  supervisor(form, args) {
    const words = supervisorWords(this.cfg);
    const [name, ...rest] = args;
    const params = rest[0]?.list === '[' ? this.params(rest.shift()) : [];
    const node = { strategy: 'one', limit: null, children: [] };
    for (const item of rest) {
      const [kind, ...parts] = item.items ?? [];
      if (kind?.atom === words.strategy) node.strategy = this.wordOf(parts[0] ?? item, words.strategies, 'a strategy');
      else if (kind?.atom === words.limit) {
        const [count, per, time] = parts;
        if (per?.atom !== 'per') this.fail(`expected (${words.limit} 3 per 5000)`, item);
        node.limit = { count: this.wholeNumber(count), per: this.wholeNumber(time ?? item) };
      } else if (kind?.atom === 'child') {
        const value = this.form(parts[0] ?? item);
        if (value.type !== 'Call') this.fail('`child` needs a call, like (child (Worker))', item);
        const { rest: [restart], ...named } = this.filed(parts.slice(1), true);
        node.children.push(this.node('Child', item, { value, ...named, restart: restart ? this.wordOf(restart, words.restarts, 'when to restart') : 'permanent' }));
      } else this.fail(`a supervisor holds (${words.strategy} ...), (${words.limit} ...) and (child ...)`, item);
    }
    return this.node('SupervisorDecl', form, { name: this.symbol(name, 'a supervisor name'), vis: null, params, ...node });
  }

  /** One word out of a fixed set, whatever its spelling: one-for-one, oneForOne. */
  wordOf(form, options, what) {
    const word = canonicalName(form.atom ?? '');
    const found = Object.keys(options).find((k) => canonicalName(options[k]) === word);
    return found ?? this.fail(`expected ${what} (${Object.values(options).map((o) => convertName(o, this.cfg.naming)).join(', ')})`, form);
  }

  wholeNumber(form) {
    const value = form.tok?.type === 'number' ? numberValue(form.tok) : NaN;
    return Number.isInteger(value) ? value : this.fail('expected an integer', form);
  }

  /** (import users), (import [a b] from users) or (import * from users) */
  import(form, args) {
    const { importStyle, name } = this.cfg;
    // The reader splits hello.users into hello and .users, so the pieces are joined again.
    const source = (parts) => {
      if (parts.length === 1 && parts[0].tok?.type === 'string') return stringValue(parts[0].tok);
      if (!parts.length || parts.some((p) => !p.atom || p.tok.type === 'string')) this.fail('expected a module name or a quoted path', form);
      return parts.map((p) => p.atom).join('');
    };
    if (importStyle === 'qualified') return this.node('Import', form, { ref: source(args) });
    const [what, from, ...rest] = args;
    if (from?.atom !== 'from') this.fail(`expected (import ${importStyle === 'open' ? '*' : '[name]'} from module)`, form);
    if (importStyle === 'open') {
      if (what.atom !== '*') this.fail(`imports in ${name} bring in everything: write \`*\``, what);
      return this.node('Import', form, { ref: source(rest), open: true });
    }
    return this.node('Import', form, { ref: source(rest), names: this.vector(what, 'the names to import').map((x) => this.symbol(x, 'a name')) });
  }

  record(h, form, args) {
    const [name, ...rest] = args;
    const props = { kind: h === 'defclass' ? 'class' : 'struct', ...this.generic(name, 'a type name'), vis: null };
    if (rest[0]?.atom === 'extends') { props.parent = this.symbol(rest[1], 'a class name'); rest.splice(0, 2); }
    if (rest[0]?.atom === 'implements') for (rest.shift(), props.traits = []; rest[0]?.atom; rest.shift()) props.traits.push(this.symbol(rest[0], 'a name'));
    props.fields = this.fields(rest.shift() ?? form);
    if (!methodsInside(this.cfg) && rest.length) this.fail(this.cfg.dataModel === 'adt' ? 'a struct holds data only. A function that takes it stands on its own' : 'structs hold data only; put functions in an `impl` form', rest[0]);
    if (methodsInside(this.cfg)) props.methods = this.joined(rest.map((m) => this.form(m)), { counts: false });
    return this.node('TypeDecl', form, props);
  }

  cond(form, clauses) {
    const out = clauses.reduceRight((otherwise, c) => {
      const [test, ...body] = this.vector(c, 'a clause');
      if (!test) this.fail('a clause needs a test', c);
      if (test.atom === 'else') return this.body(body);
      return this.node('If', c, { cond: this.form(test), then: this.body(body), else: otherwise });
    }, null);
    if (!out || Array.isArray(out)) this.fail('`cond` needs at least one test', form);
    return out;
  }

  unwrap(form) {
    const node = this.form(form);
    return node.type === 'Block' && form.items?.[0]?.atom === 'do' ? node.body : [node];
  }
}
